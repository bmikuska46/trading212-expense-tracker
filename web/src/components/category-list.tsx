"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  Baby, Banknote, Bus, Car, ChevronRight, Coffee, Dumbbell, Ellipsis, Fuel, Gift, GraduationCap, HeartPulse, House,
  PawPrint, Plane, Popcorn, Receipt, Repeat, Shirt, ShoppingBag, ShoppingBasket, Smartphone, Tag, Utensils, Zap,
  type LucideIcon,
} from "lucide-react";
import { formatEURCents, numberFormat } from "@/lib/format";
import { cn } from "@/lib/utils";

export type CategorySlice = {
  key: string; name: string; cents: number; color: string; categoryId: number | null; other: boolean;
};

// Categories are named by their owner and carry no icon, so the icon comes
// from words in the name, in English or Slovak. Anything else gets a tag.
const iconWords: [RegExp, LucideIcon][] = [
  [/grocer|potravin|supermarket|food|jedlo/i, ShoppingBasket],
  [/eat|restaur|bistro|lunch|obed|reštaur|cafe|coffee|kaviar|káv/i, Coffee],
  [/hous|rent|home|mortgage|bývan|nájom|hypot|domácn/i, House],
  [/util|energ|electric|power|elektr|plyn|gas|water|vod/i, Zap],
  [/fuel|benzín|nafta|tank/i, Fuel],
  [/car|auto/i, Car],
  [/transport|travel|cestov|doprav|mhd|bus|train|vlak|taxi/i, Bus],
  [/flight|holiday|vacation|dovolen|let/i, Plane],
  [/shop|nákup|cloth|oblečen|fashion/i, ShoppingBag],
  [/shirt|tričk/i, Shirt],
  [/health|doctor|pharm|lekár|zdrav|lekáre/i, HeartPulse],
  [/sport|gym|fitness|šport/i, Dumbbell],
  [/fun|entertain|movie|cinema|zábav|kino|hobby/i, Popcorn],
  [/subscri|predplat|stream/i, Repeat],
  [/phone|internet|mobil|telef/i, Smartphone],
  [/educat|school|course|škol|kurz|vzdel/i, GraduationCap],
  [/gift|dar/i, Gift],
  [/kid|child|baby|deti|diet/i, Baby],
  [/pet|dog|cat|zviera|pes|mačk/i, PawPrint],
  [/salary|income|wage|mzda|výplat|príjem/i, Banknote],
  [/bill|fee|tax|poplat|daň|účet/i, Receipt],
  [/dining|meal/i, Utensils],
];

export function categoryIcon(name: string): LucideIcon {
  return iconWords.find(([words]) => words.test(name))?.[1] ?? Tag;
}

export function CategoryTile({ icon: Icon, color, className }: { icon: LucideIcon; color?: string; className?: string }) {
  return <span aria-hidden="true" className={cn("grid size-9 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground", className)}
    style={color ? { background: `color-mix(in oklab, ${color} 14%, transparent)`, color } : undefined}>
    <Icon className="size-[1.0625rem]" strokeWidth={2} />
  </span>;
}

const percent = numberFormat({ style: "percent", maximumFractionDigits: 1 });

// CategoryList ranks the period's spending by category. Each bar is the
// category's share of everything spent, so the longest bar is the largest
// share. With onPick, a category toggles a filter instead of opening the
// register. Other still opens the register, since no single category filter
// covers it, and uncategorized spending has no filter to open.
export function CategoryList({ slices, label, href, selected = null, onPick }: {
  slices: CategorySlice[]; label: string; href: (categoryId: number | null) => string;
  selected?: string | null; onPick?: (slice: CategorySlice) => void;
}) {
  const t = useTranslations("dashboard.charts");
  const total = slices.reduce((sum, slice) => sum + slice.cents, 0);
  const pickable = (slice: CategorySlice) => onPick !== undefined && !slice.other && slice.categoryId !== null;

  return <ul className="flex flex-col px-2 pb-2" aria-label={t("byCategoryIn", { period: label })}>
    {slices.map((slice) => {
      const share = total > 0 ? slice.cents / total : 0;
      const isSelected = slice.key === selected;
      const action = pickable(slice) ? "pick" : slice.other || slice.categoryId !== null ? "link" : "none";
      const content = <>
        <CategoryTile icon={slice.other ? Ellipsis : categoryIcon(slice.name)} color={slice.color} />
        <span className="flex min-w-0 flex-col gap-1.5">
          <span className="truncate font-medium">{slice.name}</span>
          <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
            <span className="block h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none"
              style={{ width: `${Math.max(share * 100, 1.5)}%`, background: slice.color }} />
          </span>
        </span>
        <span className="text-right font-medium tabular-nums">
          {formatEURCents(slice.cents)}<span className="sr-only">, {percent.format(share)}</span>
        </span>
        {action === "none" ? <span /> : <ChevronRight aria-hidden="true"
          className={cn("size-4 text-faint transition-transform", isSelected && "rotate-90 text-foreground")} />}
      </>;
      const className = cn("grid w-full grid-cols-[2.25rem_minmax(0,1fr)_minmax(5.75rem,auto)_1rem] items-center gap-3 rounded-xl px-2 py-2.5 text-left",
        "transition-colors focus-visible:-outline-offset-2",
        isSelected ? "bg-accent" : "hover:bg-muted/60");
      return <li key={slice.key} className="border-b border-border/70 last:border-0 has-[[aria-pressed=true]]:border-transparent">
        {action === "pick"
          ? <button type="button" aria-pressed={isSelected} onClick={() => onPick?.(slice)} className={className}>
            {content}<span className="sr-only">{t("focus")}</span>
          </button>
          : action === "link"
          ? <Link href={href(slice.other ? null : slice.categoryId)} className={className}>
            {content}<span className="sr-only">{t("showTransactions")}</span>
          </Link>
          : <div className={cn(className, "hover:bg-transparent")}>{content}</div>}
      </li>;
    })}
  </ul>;
}
