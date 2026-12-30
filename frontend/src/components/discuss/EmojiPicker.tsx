"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const groups = [
  { label: "Smileys", entries: [["😀","Smile"],["😂","Laugh"],["🙂","Slight smile"],["😉","Wink"],["😍","Heart eyes"],["😮","Surprised"],["😢","Sad"],["😎","Cool"],["🤔","Thinking"],["😅","Relieved"],["🤣","Rolling laugh"],["🙃","Upside-down face"]] },
  { label: "Gestures", entries: [["👍","Thumbs up"],["👎","Thumbs down"],["👏","Clap"],["🙌","Raise hands"],["🙏","Thanks"],["👋","Wave"],["🤝","Handshake"],["💪","Strong"],["✌️","Peace"],["👌","OK"]] },
  { label: "Work", entries: [["✅","Complete"],["📌","Pin"],["📅","Calendar"],["💡","Idea"],["📝","Note"],["📣","Announcement"],["👀","Eyes"],["🚀","Rocket"],["⏰","Reminder"],["⚠️","Warning"],["📎","Paperclip"],["💬","Chat"]] },
  { label: "Symbols", entries: [["❤️","Heart"],["🎉","Celebration"],["🎂","Birthday"],["🔥","Fire"],["✨","Sparkles"],["⭐","Star"],["💯","Hundred"],["🎯","Target"],["☕","Coffee"],["🌟","Glowing star"]] },
];

const names = new Map(groups.flatMap(({ entries }) => entries.map(([emoji, name]) => [emoji, name])));
let recent: string[] = [];

export default function EmojiPicker({ onSelect }: { onSelect: (emoji: string) => void }) {
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const visible = [
    ...(!needle && recent.length ? [{ label: "Recently used", entries: recent.map((emoji) => [emoji, names.get(emoji) ?? emoji]) }] : []),
    ...groups.map((group) => ({
      ...group,
      entries: group.entries.filter(([emoji, name]) => emoji.includes(needle) || name.toLowerCase().includes(needle) || group.label.toLowerCase().includes(needle)),
    })).filter((group) => group.entries.length),
  ];
  return (
    <div className="min-w-0 space-y-3">
      <Input autoFocus type="search" value={search} onChange={(event) => setSearch(event.target.value)}
        placeholder="Search emojis" aria-label="Search emojis" />
      <div className="max-h-[min(42dvh,20rem)] space-y-3 overflow-y-auto pr-1">
        {visible.map((group) => (
          <section key={group.label} aria-label={group.label}>
            <h3 className="mb-1 text-xs font-medium text-muted-foreground">{group.label}</h3>
            <div className="grid grid-cols-6 sm:grid-cols-8">
              {group.entries.map(([emoji, label]) => (
                <Button type="button" key={emoji} variant="ghost" size="icon" aria-label={label} title={label}
                  onClick={() => { recent = [emoji, ...recent.filter((item) => item !== emoji)].slice(0, 12); onSelect(emoji); }}>
                  <span className="text-xl" aria-hidden="true">{emoji}</span>
                </Button>
              ))}
            </div>
          </section>
        ))}
        {!visible.length && <p className="p-2 text-sm text-muted-foreground">No emojis found.</p>}
      </div>
    </div>
  );
}
