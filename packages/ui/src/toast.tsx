"use client";

import type { ComponentProps, ReactNode } from "react";
import { Toast } from "@heroui/react";

export { toast, toastQueue, Toast } from "@heroui/react";

/**
 * Mount once near the app root (dashboard layout / site layout).
 * Fires via `toast.success(...)`, `toast.danger(...)` etc. from
 * @amarbhaiya/ui — replaces the legacy sonner Toaster during migration.
 */
type ToastProviderProps = ComponentProps<typeof Toast.Provider>;

export function ToastProvider({
  children,
  ...props
}: ToastProviderProps & { children?: ReactNode }) {
  return (
    <>
      <Toast.Provider {...props} />
      {children}
    </>
  );
}
