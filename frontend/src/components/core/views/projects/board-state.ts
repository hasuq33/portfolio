import type { Stage, WorkPage, WorkRow } from "./types";

export type Transfer = { row: WorkRow; destination: Stage; before?: string };
export function accepts(stage: Stage, row: WorkRow) {
  return (
    row.active &&
    row._access.write &&
    stage.companyId === row.companyId &&
    (!stage.restricted ||
      (!!row.projectId && stage.projectIds.includes(row.projectId)))
  );
}
// Ordering is local to a project even on a combined board.
export function shift(
  page: WorkPage,
  { row, destination, before }: Transfer,
): WorkPage {
  const records = page.records.filter((item) => item._id !== row._id);
  const index = records.findIndex(
    (item) =>
      item._id === before &&
      item.projectId === row.projectId &&
      item.stageId === destination._id,
  );
  records.splice(index === -1 ? records.length : index, 0, {
    ...row,
    stageId: destination._id,
    stageName: destination.name,
  });
  const groups = page.groups.map((group) => {
    const delta =
      Number(group.key === destination._id) - Number(group.key === row.stageId);
    return {
      ...group,
      count: group.count + delta,
      urgent: group.urgent + (row.isUrgent ? delta : 0),
    };
  });
  return { ...page, records, groups };
}
