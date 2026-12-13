"use client";

import type { ComponentProps, ReactNode } from "react";
import {
  Checkbox,
  Description,
  FieldError,
  Input as HeroInput,
  Label,
  Switch,
  TextArea as HeroTextArea,
  TextField,
} from "@heroui/react";

import { cn } from "./cn";

export { Checkbox, Description, FieldError, Label, Switch, TextField };

type HeroInputProps = ComponentProps<typeof HeroInput>;

/**
 * Labelled text input used inside native <form action={serverAction}> forms.
 * React Aria renders a real <input name=...>, so FormData submission keeps
 * working unchanged. Pass `label` to render the HeroUI Label + FieldError,
 * or compose manually with TextField/Input/Label from this package.
 */
export interface InputProps extends Omit<HeroInputProps, "size"> {
  label?: ReactNode;
  errorMessage?: ReactNode;
  textFieldClassName?: string;
  size?: "sm" | "md" | "lg";
}

export function Input({
  label,
  errorMessage,
  className,
  textFieldClassName,
  size,
  ...props
}: InputProps) {
  return (
    <TextField
      className={cn("w-full", textFieldClassName)}
      isInvalid={Boolean(errorMessage)}
      {...(size ? { size } : {})}
    >
      {label ? <Label>{label}</Label> : null}
      <HeroInput className={cn("min-h-11 bg-surface", className)} {...props} />
      {errorMessage ? <FieldError>{errorMessage}</FieldError> : null}
    </TextField>
  );
}

type HeroTextAreaProps = ComponentProps<typeof HeroTextArea>;

export interface TextAreaProps extends Omit<HeroTextAreaProps, "size"> {
  label?: ReactNode;
  errorMessage?: ReactNode;
  textFieldClassName?: string;
}

export function TextArea({
  label,
  errorMessage,
  className,
  textFieldClassName,
  ...props
}: TextAreaProps) {
  return (
    <TextField
      className={cn("w-full", textFieldClassName)}
      isInvalid={Boolean(errorMessage)}
    >
      {label ? <Label>{label}</Label> : null}
      <HeroTextArea className={cn("bg-surface", className)} {...props} />
      {errorMessage ? <FieldError>{errorMessage}</FieldError> : null}
    </TextField>
  );
}

export { HeroInput, HeroTextArea };
