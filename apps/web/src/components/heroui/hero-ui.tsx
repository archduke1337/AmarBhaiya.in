"use client";

import type { ComponentProps } from "react";
import { Button as HeroButtonBase, Card, Chip, ProgressBar } from "@heroui/react";

import { cn } from "@/lib/utils/cn";

/**
 * HeroUI adapters themed by the ui-craft token spine.
 *
 * HeroUI v3 variables (--accent, --surface, --background, --radius…) share
 * names with `.ui-craft/tokens.md`, and `globals.css` defines them AFTER
 * the HeroUI import in the same `@layer base`, so the project tokens win:
 * saffron accent, cream/OLED surfaces, 0.875rem radius — in both modes.
 *
 * ui-craft constraints honored here:
 * - 44px minimum touch targets (min-h-11 on every adapter button).
 * - Editorial split: cards stay dashboard-clean (no RetroPanel in dashboards);
 *   marketing surfaces keep RetroPanel/card-bezel patterns.
 * - Status colors keep Tailwind hues with dark: variants (project decision).
 */

type HeroButtonProps = ComponentProps<typeof HeroButtonBase>;

export function HeroButton({ className, ...props }: HeroButtonProps) {
  return <HeroButtonBase className={cn("min-h-11", className)} {...props} />;
}

export { Card, Chip, ProgressBar };
