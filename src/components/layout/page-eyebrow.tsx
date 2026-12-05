"use client";

import { useTranslations } from "next-intl";

/** Small monospace label above a page title, naming its sidebar group. */
export function PageEyebrow({ group }: { group: "groupWork" | "groupGrow" | "groupSetup" }) {
  const t = useTranslations("Sidebar");
  return <p className="eyebrow text-muted-foreground">{t(group)}</p>;
}
