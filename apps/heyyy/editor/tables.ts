// Adds, deletes and moves a table's rows and columns, in its Markdown.
import { cells } from "./blocks.ts";

export type TableAct = "row-add" | "row-delete" | "row-up" | "row-down" | "column-add" | "column-delete";

// The table after one change, or why it can't be made. Row 0 is the header. Lines nobody asked to change stay as they are.
export function reshape(table: string, act: TableAct, row: number, column: number): { text: string } | { no: string } {
  const lines = table.split("\n");
  const line = row === 0 ? 0 : row + 1;
  const width = cells(lines[0]).length;
  const swap = (a: number, b: number) => ([lines[a], lines[b]] = [lines[b], lines[a]]);
  if (act === "row-add") lines.splice(Math.max(line, 1) + 1, 0, `|${"  |".repeat(width)}`);
  else if (act.startsWith("row") && row === 0) return { no: "The top row stays first." };
  else if (act === "row-delete") {
    if (lines.length < 4) return { no: "It's the only row. Delete the table instead." };
    lines.splice(line, 1);
  } else if (act === "row-up") {
    if (row === 1) return { no: "It's already the first row." };
    swap(line, line - 1);
  } else if (act === "row-down") {
    if (line === lines.length - 1) return { no: "It's already the last row." };
    swap(line, line + 1);
  } else {
    if (act === "column-delete" && width === 1) return { no: "It's the only column. Delete the table instead." };
    lines.forEach((text, i) => {
      const parts = text.trimEnd().split(/(?<!\\)\|/).slice(1, -1);
      if (act === "column-add") parts.splice(column + 1, 0, i === 1 ? "---" : i === 0 ? " New " : "  ");
      else parts.splice(column, 1);
      lines[i] = `|${parts.join("|")}|`;
    });
  }
  return { text: lines.join("\n") };
}
