"use client";

import { createContext, ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { readViewSearch, writeViewSearch } from "@/components/web/view-search-url";
import {
  createViewSearchState,
  defaultViewSearchConfig,
  ViewFilter,
  ViewSearchConfig,
  ViewSearchState,
} from "@/components/web/search-status-bar.types";

interface ViewSearchContextValue {
  config: ViewSearchConfig;
  state: ViewSearchState;
  configure: (config: ViewSearchConfig) => void;
  reset: () => void;
  clear: () => void;
  setQuery: (query: string) => void;
  setSearchField: (field: string | null) => void;
  toggleFilter: (filter: ViewFilter) => void;
  setGroupBy: (field: string | null) => void;
  setView: (view: string) => void;
}

const ViewSearchContext = createContext<ViewSearchContextValue | null>(null);

export function ViewSearchProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<ViewSearchConfig>(defaultViewSearchConfig);
  const [state, setState] = useState<ViewSearchState>(() => createViewSearchState());

  const configure = useCallback((nextConfig: ViewSearchConfig) => {
    const normalized = { ...defaultViewSearchConfig, ...nextConfig };
    setConfig(normalized);
    setState(createViewSearchState(normalized));
  }, []);

  const reset = useCallback(() => {
    setConfig(defaultViewSearchConfig);
    setState(createViewSearchState());
  }, []);

  const clear = useCallback(() => {
    setState(createViewSearchState(config));
  }, [config]);

  const setQuery = useCallback((query: string) => {
    setState((current) => ({ ...current, query }));
  }, []);

  const setSearchField = useCallback((searchField: string | null) => {
    setState((current) => ({ ...current, searchField }));
  }, []);

  const toggleFilter = useCallback((filter: ViewFilter) => {
    setState((current) => {
      const selected = current.filters.some((item) => item.id === filter.id);
      return {
        ...current,
        filters: selected
          ? current.filters.filter((item) => item.id !== filter.id)
          : [...current.filters, filter],
      };
    });
  }, []);

  const setGroupBy = useCallback((groupBy: string | null) => {
    setState((current) => ({ ...current, groupBy }));
  }, []);

  const setView = useCallback((view: string) => {
    setState((current) => ({ ...current, view }));
  }, []);

  const value = useMemo(() => ({
    config,
    state,
    configure,
    reset,
    clear,
    setQuery,
    setSearchField,
    toggleFilter,
    setGroupBy,
    setView,
  }), [config, state, configure, reset, clear, setQuery, setSearchField, toggleFilter, setGroupBy, setView]);

  return <ViewSearchContext.Provider value={value}>{children}</ViewSearchContext.Provider>;
}

export function useViewSearch() {
  const context = useContext(ViewSearchContext);
  if (!context) throw new Error("useViewSearch must be used inside ViewSearchProvider");
  return context;
}

/** Routes that opt in own their search config; their filter state lives in the URL. */
export function UrlViewSearchProvider({ children, config }: { children: ReactNode; config: ViewSearchConfig }) {
  const params = useSearchParams();
  const queryString = params.toString();
  const state = useMemo(() => readViewSearch(new URLSearchParams(queryString), config), [config, queryString]);
  const change = useCallback((update: (previous: ViewSearchState) => ViewSearchState, replace = false) => {
    const url = new URL(window.location.href);
    writeViewSearch(url.searchParams, update(readViewSearch(url.searchParams, config)));
    if (url.href !== window.location.href)
      window.history[replace ? "replaceState" : "pushState"](null, "", url);
  }, [config]);
  const value = useMemo<ViewSearchContextValue>(() => ({
    config, state, configure: () => {}, reset: () => {},
    clear: () => change((previous) => ({ ...createViewSearchState(config), view: previous.view })),
    setQuery: (query) => change((previous) => ({ ...previous, query: query.slice(0, 500) }), true),
    setSearchField: (searchField) => change((previous) => ({ ...previous, searchField })),
    toggleFilter: (filter) => change((previous) => ({
      ...previous, filters: previous.filters.some((item) => item.id === filter.id)
        ? previous.filters.filter((item) => item.id !== filter.id)
        : [...previous.filters.filter((item) => item.field !== filter.field), filter],
    })),
    setGroupBy: (groupBy) => change((previous) => ({ ...previous, groupBy })),
    setView: (view) => change((previous) => ({ ...previous, view })),
  }), [change, config, state]);
  return <ViewSearchContext.Provider value={value}>{children}</ViewSearchContext.Provider>;
}
