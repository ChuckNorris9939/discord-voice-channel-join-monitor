import { OverlayToaster, Position, type ToastProps, type Toaster } from "@blueprintjs/core";

let toasterPromise: Promise<Toaster> | undefined;

function getToaster(): Promise<Toaster> {
  toasterPromise ??= OverlayToaster.create({ position: Position.TOP_RIGHT, maxToasts: 5 });
  return toasterPromise;
}

/** Show a toast; returns its key so it can be updated or dismissed later. */
export async function showToast(props: ToastProps, key?: string): Promise<string> {
  const toaster = await getToaster();
  return toaster.show({ timeout: 5000, ...props }, key);
}

export async function dismissToast(key: string): Promise<void> {
  (await getToaster()).dismiss(key);
}
