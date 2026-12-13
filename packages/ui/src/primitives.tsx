"use client";

import type { ReactNode } from "react";
import {
  Avatar,
  AvatarGroup,
  Card,
  Chip,
  EmptyState,
  Meter,
  ProgressBar,
  ProgressCircle,
  SearchField,
  Separator,
  Skeleton,
  Spinner,
} from "@heroui/react";

import { cn } from "./cn";

export {
  Avatar,
  AvatarGroup,
  Card,
  Chip,
  EmptyState,
  Meter,
  ProgressBar,
  ProgressCircle,
  SearchField,
  Separator,
  Skeleton,
  Spinner,
};

/**
 * Pill badge replacing the legacy shadcn Badge. HeroUI's own Badge is a
 * positional notification dot, so status pills use Chip styling with the
 * project semantic tokens instead.
 */
export type BadgeVariant =
  | "default"
  | "secondary"
  | "success"
  | "warning"
  | "danger"
  | "outline";

const badgeClasses: Record<BadgeVariant, string> = {
  default: "bg-accent text-accent-foreground",
  secondary:
    "bg-surface-secondary text-foreground dark:bg-surface-secondary dark:text-foreground",
  success: "bg-success/10 text-success dark:bg-success/15 dark:text-success",
  warning: "bg-warning/15 text-warning dark:bg-warning/20 dark:text-warning",
  danger: "bg-danger/10 text-danger dark:bg-danger/15 dark:text-danger",
  outline: "border border-border text-foreground",
};

export function Badge({
  variant = "default",
  className,
  children,
}: {
  variant?: BadgeVariant;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap",
        badgeClasses[variant],
        className
      )}
    >
      {children}
    </span>
  );
}
