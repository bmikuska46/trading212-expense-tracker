import type { ReactNode } from "react";
import { CardAction, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

// PanelHeader is the card header: a title, an optional count beside it and an
// action on the right.
export function PanelHeader({ id, title, count, action, className }: {
  id?: string; title: ReactNode; count?: ReactNode; action?: ReactNode; className?: string;
}) {
  return <CardHeader className={cn("min-h-12 items-center px-4 pt-3.5 pb-2", className)}>
    <CardTitle>
      <h2 id={id} className="flex items-center gap-2 text-[0.9375rem] font-semibold tracking-tight">
        {title}
        {count !== undefined && <span className="rounded-full bg-muted px-1.5 text-[0.6875rem] font-medium tabular-nums text-muted-foreground">{count}</span>}
      </h2>
    </CardTitle>
    {action && <CardAction className="row-span-1 flex items-center gap-2 self-center text-xs text-muted-foreground">{action}</CardAction>}
  </CardHeader>;
}

// Table heads and cells in panels share a wider inset at the panel edges.
export const headClass = "h-9 px-2 text-xs font-medium text-muted-foreground first:pl-4 last:pr-4";
export const cellClass = "px-2 py-2.5 first:pl-4 last:pr-4";

// Panel footers carry a short faint note.
export const footerClass = "bg-transparent px-4 py-3 text-xs text-faint";

// Alerts inside pages are compact strips like the notifications, so a page
// reads top to bottom without large gaps.
export const alertClass = "px-3 py-2.5 text-[0.8125rem]";
export const alertDescriptionClass = "text-[0.8125rem] [&_p:not(:last-child)]:mb-1.5";

// Long forms use small labels and descriptions; legends match table heads.
export const compactFields = "[&_[data-slot=field]]:gap-1 [&_[data-slot=field-label]]:text-xs [&_[data-slot=field-label]]:text-muted-foreground [&_[data-slot=field-description]]:text-xs [&_[data-slot=field-error]]:text-xs";
export const legendClass = "text-xs font-medium text-muted-foreground";
