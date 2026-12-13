"use client";
import { useEffect, useRef } from "react";
import { apiFetch } from "@/lib/orm_service";
export type LiveSignal = {
  event: string;
  model: string;
  id?: string;
  version?: number;
};
type Listener = (signal: LiveSignal) => void;
const channels = new Map<
  string,
  { model: string; id?: string; listeners: Set<Listener> }
>();
let ws: WebSocket | undefined,
  timer: ReturnType<typeof setTimeout> | undefined,
  delay = 750;
function send(action: string, model: string, id?: string) {
  if (ws?.readyState === WebSocket.OPEN)
    ws.send(JSON.stringify({ action, model, id }));
}
function connect() {
  if (ws || timer || !channels.size) return;
  const target = new URL(
    (process.env.NEXT_PUBLIC_BACKEND_URL ?? "") + "/communication/live",
    location.href,
  );
  target.protocol = target.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(target);
  ws = socket;
  socket.onopen = () => {
    if (ws !== socket) return;
    delay = 750;
    for (const c of channels.values()) send("join", c.model, c.id);
  };
  socket.onmessage = (event) => {
    if (socket !== ws) return;
    const signal: LiveSignal = JSON.parse(event.data);
    for (const channel of channels.values()) {
      if (
        channel.model === signal.model &&
        (!channel.id || channel.id === signal.id)
      )
        for (const listener of channel.listeners) listener(signal);
    }
  };
  socket.onclose = () => {
    if (socket !== ws) return;
    ws = undefined;
    for (const c of channels.values())
      for (const listener of c.listeners)
        listener({ event: "offline", model: c.model, id: c.id });
    if (!channels.size) return;
    timer = setTimeout(async () => {
      try {
        await apiFetch({ url: "/auth/user", suppressGlobalError: true });
      } finally {
        timer = undefined;
        connect();
      }
    }, delay);
    delay = Math.min(15000, delay * 2);
  };
}
export function useLive(
  model: string,
  id: string | undefined,
  callback: Listener,
  enabled = true,
) {
  const latest = useRef(callback);
  useEffect(() => {
    latest.current = callback;
  }, [callback]);
  useEffect(() => {
    if (!enabled || typeof WebSocket === "undefined") return;
    const key = model + ":" + (id ?? "*");
    const listener: Listener = (event) => latest.current(event);
    let c = channels.get(key);
    if (!c) {
      c = { model, id, listeners: new Set() };
      channels.set(key, c);
      send("join", model, id);
    }
    c.listeners.add(listener);
    connect();
    return () => {
      const group = channels.get(key);
      group?.listeners.delete(listener);
      if (group && !group.listeners.size) {
        send("leave", model, id);
        channels.delete(key);
      }
      if (!channels.size) {
        clearTimeout(timer);
        timer = undefined;
        const old = ws;
        ws = undefined;
        old?.close();
      }
    };
  }, [model, id, enabled]);
}
