import * as Primitive from "@radix-ui/react-context-menu";
import { Check, ChevronRight } from "lucide-react";
import type { ComponentProps } from "react";

/** shadcn/ui composition using Desktop's existing portal and theme tokens. */
export const ContextMenu = Primitive.Root;
export const ContextMenuTrigger = Primitive.Trigger;
export const ContextMenuLabel = Primitive.Label;
export const ContextMenuSeparator = Primitive.Separator;
export const ContextMenuSub = Primitive.Sub;
export const ContextMenuRadioGroup = Primitive.RadioGroup;
export function ContextMenuItem(props: ComponentProps<typeof Primitive.Item>) {
  return <Primitive.Item {...props} className="ui-context-item" />;
}
export function ContextMenuSubTrigger({ children, ...props }: ComponentProps<typeof Primitive.SubTrigger>) {
  return <Primitive.SubTrigger {...props} className="ui-context-item">{children}<ChevronRight size={14} style={{ marginLeft: "auto" }} /></Primitive.SubTrigger>;
}
export function ContextMenuSubContent(props: ComponentProps<typeof Primitive.SubContent>) {
  return <Primitive.Portal><Primitive.SubContent {...props} collisionPadding={8} className="desktop-overlay ui-context-menu" /></Primitive.Portal>;
}
export function ContextMenuContent(props: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Portal><Primitive.Content {...props} collisionPadding={8} className={`desktop-overlay ui-context-menu ${props.className ?? ""}`} /></Primitive.Portal>;
}
export function ContextMenuCheckboxItem({ children, ...props }: ComponentProps<typeof Primitive.CheckboxItem>) {
  return <Primitive.CheckboxItem {...props} className="ui-context-item">
    <span className="ui-context-indicator"><Primitive.ItemIndicator><Check /></Primitive.ItemIndicator></span>{children}
  </Primitive.CheckboxItem>;
}
export function ContextMenuRadioItem({ children, ...props }: ComponentProps<typeof Primitive.RadioItem>) {
  return <Primitive.RadioItem {...props} className="ui-context-item">
    <span className="ui-context-indicator"><Primitive.ItemIndicator><Check /></Primitive.ItemIndicator></span>{children}
  </Primitive.RadioItem>;
}
