import { createViewSearchState, type ViewSearchConfig, type ViewSearchState } from "./search-status-bar.types";

export function readViewSearch(params: URLSearchParams, config: ViewSearchConfig): ViewSearchState {
  const defaults = createViewSearchState(config);
  const view = params.get("view");
  const searchField = params.get("field");
  const groupBy = params.get("group");
  const ids = params.getAll("filter");
  return {
    ...defaults,
    view: config.viewOptions?.some((item) => item.value === view) ? view : defaults.view,
    query: (params.get("q") ?? "").slice(0, 500),
    searchField: config.searchableFields?.some((item) => item.name === searchField) ? searchField : null,
    filters: config.filterOptions?.filter((item) => ids.includes(item.id)) ?? [],
    groupBy: config.groupByOptions?.some((item) => item.value === groupBy) ? groupBy : null,
  };
}

export function writeViewSearch(params: URLSearchParams, state: ViewSearchState) {
  for (const [key, value] of Object.entries({ view: state.view, q: state.query, field: state.searchField, group: state.groupBy })) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  params.delete("filter");
  for (const { id } of state.filters) params.append("filter", id);
}
