import * as SliderPrimitive from "@radix-ui/react-slider";
import type { ComponentProps } from "react";

/** Owned Radix composition, following the Desktop's shadcn-style components. */
export function Slider({
  className = "",
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  ...props
}: ComponentProps<typeof SliderPrimitive.Root>) {
  return (
    <SliderPrimitive.Root {...props} className={`ui-slider ${className}`}>
      <SliderPrimitive.Track className="ui-slider-track">
        <SliderPrimitive.Range className="ui-slider-range" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        className="ui-slider-thumb"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
      />
    </SliderPrimitive.Root>
  );
}
