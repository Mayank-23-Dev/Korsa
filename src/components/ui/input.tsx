import * as React from 'react';
import { cn } from '@/lib/utils';

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        'flex h-9 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-stone-100 placeholder:text-stone-500 transition focus:border-[#38bdf8]/70 focus:bg-[#08080a] focus:ring-1 focus:ring-[#38bdf8]/35 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = 'Input';
