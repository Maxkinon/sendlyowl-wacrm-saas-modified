// ============================================================
// UsageBar — progress bar + label for one usage counter
// ============================================================

import { cn } from "@/lib/utils";

interface UsageBarProps {
  label: string;
  current: number;
  max: number;
  unit?: string;
  warnAt?: number; // 0.0 to 1.0 — turn amber when above this fraction
}

export function UsageBar({
  label,
  current,
  max,
  unit = "",
  warnAt = 0.8,
}: UsageBarProps) {
  const unlimited = max < 0;
  const pct = unlimited ? 0 : Math.min((current / max) * 100, 100);
  const warn = !unlimited && pct >= warnAt * 100;
  const full = !unlimited && pct >= 100;

  const fmtNum = (n: number) => n.toLocaleString("en-IN");

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-sm">
        <span className="font-medium text-foreground">{label}</span>
        <span className="text-muted-foreground">
          <span className={cn(full && "font-semibold text-destructive", warn && !full && "font-semibold text-amber-600")}>
            {fmtNum(current)}
          </span>
          <span className="mx-1">/</span>
          <span>{unlimited ? "∞" : fmtNum(max)}</span>
          {unit && <span className="ml-1">{unit}</span>}
        </span>
      </div>
      {!unlimited && (
        <div className="relative h-2 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              "h-full rounded-full transition-all duration-300",
              full
                ? "bg-destructive"
                : warn
                  ? "bg-amber-500"
                  : "bg-primary",
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}
