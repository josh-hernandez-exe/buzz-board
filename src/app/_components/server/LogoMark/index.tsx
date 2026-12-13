import { useId } from "react";

import { cn } from "@/app/_lib/utils";
import { LOGO_CSS_PALETTE, logoSvg, type LogoVariant } from "@/utils/logo/logo";

/**
 * The Buzz Board logo, inline so it follows the theme: the hexagon, arcs and
 * score tiles take the surrounding text colour (`currentColor`, so ink on
 * paper, paper on the dark and stage themes) and the dome uses the brand
 * buzzer tokens. Size it with `className` (for example `size-6`).
 *
 * Use `compact` below about 32px (headers, tab-like chrome) and `full` for
 * larger placements such as the home page. Decorative unless given a
 * `title`. Static copies for READMEs, slides and icons are in public/brand.
 */
export function LogoMark({
  variant = "compact",
  title,
  className,
}: {
  variant?: LogoVariant;
  title?: string;
  className?: string;
}) {
  // Each instance needs its own gradient id; useId also differs per request.
  const id = `bb${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <span
      className={cn("inline-block shrink-0 [&>svg]:size-full", className)}
      dangerouslySetInnerHTML={{
        __html: logoSvg({ variant, palette: LOGO_CSS_PALETTE, id, title }),
      }}
    />
  );
}
