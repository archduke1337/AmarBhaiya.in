"use client";

import {
  cloneElement,
  isValidElement,
  type ComponentProps,
  type ReactElement,
} from "react";
import { Button as HeroButtonBase } from "@heroui/react";

import { cn } from "./cn";

/**
 * Unified button for both apps.
 *
 * Accepts both HeroUI variant names and the legacy shadcn names used across
 * the codebase during migration:
 *   default -> primary, destructive -> danger, link -> tertiary (underlined)
 * Sizes: xs | sm | default(md) | lg | icon.
 *
 * `href` renders a real anchor (React Aria link-button) — preferred over
 * `asChild` for link-styled buttons. `asChild` is kept as a migration shim:
 * it clones the single child (usually a Next <Link>) and merges button
 * classes onto it.
 */
export type ButtonVariant =
  | "primary"
  | "secondary"
  | "tertiary"
  | "outline"
  | "ghost"
  | "danger"
  | "danger-soft"
  | "default"
  | "destructive"
  | "link";

export type ButtonSize = "xs" | "sm" | "default" | "md" | "lg" | "icon";

type HeroBaseProps = ComponentProps<typeof HeroButtonBase>;

export interface ButtonProps
  extends Omit<HeroBaseProps, "variant" | "size" | "color"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  href?: string;
  asChild?: boolean;
}

const variantMap: Record<ButtonVariant, NonNullable<HeroBaseProps["variant"]>> = {
  primary: "primary",
  default: "primary",
  secondary: "secondary",
  tertiary: "tertiary",
  outline: "outline",
  ghost: "ghost",
  danger: "danger",
  destructive: "danger",
  "danger-soft": "danger-soft",
  link: "tertiary",
};

const sizeMap: Record<Exclude<ButtonSize, "xs" | "icon">, NonNullable<HeroBaseProps["size"]>> = {
  sm: "sm",
  default: "md",
  md: "md",
  lg: "lg",
};

const asChildVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-accent-foreground shadow-[0_4px_16px_color-mix(in_oklab,var(--accent)_30%,transparent)] hover:bg-primary-hover",
  default:
    "bg-accent text-accent-foreground shadow-[0_4px_16px_color-mix(in_oklab,var(--accent)_30%,transparent)] hover:bg-primary-hover",
  secondary: "bg-surface-secondary text-foreground hover:bg-surface-hover",
  tertiary: "bg-transparent text-foreground hover:bg-surface-hover",
  outline: "border border-border bg-surface text-foreground hover:bg-surface-hover",
  ghost: "bg-transparent text-foreground hover:bg-surface-hover",
  danger: "bg-danger text-danger-foreground hover:bg-danger/90",
  destructive: "bg-danger text-danger-foreground hover:bg-danger/90",
  "danger-soft": "bg-danger/10 text-danger hover:bg-danger/15",
  link: "bg-transparent text-accent underline-offset-4 hover:underline",
};

export function Button({
  variant = "primary",
  size = "default",
  href,
  asChild = false,
  className,
  children,
  isIconOnly,
  type,
  ...props
}: ButtonProps) {
  const mergedClassName = cn(
    size === "xs" ? "min-h-9" : "min-h-11",
    size === "xs" && "px-2.5 text-xs",
    variant === "link" && "underline-offset-4 hover:underline",
    className
  );

  if (asChild && isValidElement(children)) {
    const child = children as ReactElement<{ className?: string }>;
    return cloneElement(child, {
      className: cn(
        "inline-flex items-center justify-center gap-2 rounded-[var(--radius)] px-4 text-sm font-semibold whitespace-nowrap transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-accent/60 disabled:pointer-events-none disabled:opacity-45",
        asChildVariantClasses[variant],
        size === "lg" && "px-6 text-base",
        size === "sm" && "px-3 text-sm",
        mergedClassName,
        child.props.className
      ),
    });
  }

  return (
    <HeroButtonBase
      {...props}
      // React Aria renders an anchor when href is present.
      {...(href ? { href } : {})}
      {...(type ? { type } : {})}
      variant={variantMap[variant]}
      size={size === "icon" ? "md" : sizeMap[size === "xs" ? "default" : size]}
      isIconOnly={isIconOnly ?? size === "icon"}
      className={mergedClassName}
    >
      {children}
    </HeroButtonBase>
  );
}
