import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl text-xs font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8] disabled:pointer-events-none disabled:opacity-40 active:scale-[0.98]',
  {
    variants: {
      variant: {
        bhauti:
          'text-white font-semibold bg-gradient-to-r from-[#1e3fd8] via-[#2552f5] to-[#38bdf8] shadow-[0_2px_14px_rgba(30,63,216,0.45),inset_0_1px_0_rgba(255,255,255,0.3)] hover:brightness-110',
        sky: 'bg-[#38bdf8] text-[#08080a] font-semibold shadow-[0_0_20px_-6px_rgba(56,189,248,0.6)] hover:bg-[#7dd3fc]',
        glass:
          'border border-white/10 bg-white/[0.04] text-stone-300 hover:border-white/20 hover:bg-white/[0.08] hover:text-white',
        outline:
          'border border-[#27272a] bg-[#0b0d14] text-stone-300 hover:border-[#38bdf8]/50 hover:text-white',
        ghost: 'text-stone-400 hover:bg-white/[0.06] hover:text-stone-100',
        destructive:
          'border border-red-500/40 bg-red-500/15 text-red-300 hover:bg-red-500/25',
      },
      size: {
        default: 'h-9 px-3.5 py-1.5',
        sm: 'h-7 rounded-lg px-2.5 text-[11px]',
        lg: 'h-11 rounded-xl px-5 text-sm',
        icon: 'h-8 w-8 rounded-lg p-0',
      },
    },
    defaultVariants: {
      variant: 'glass',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  ),
);
Button.displayName = 'Button';

export { buttonVariants };
