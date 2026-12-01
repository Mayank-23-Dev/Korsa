import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 font-sans text-[11px] font-medium tabular-nums transition-colors',
  {
    variants: {
      variant: {
        default: 'border-white/[0.08] bg-white/[0.04] text-[#9ca3af]',
        electric: 'border-[#4f7cff]/35 bg-[#4f7cff]/12 text-[#93b7ff]',
        cobalt: 'border-white/[0.12] bg-white/[0.06] text-[#93b7ff]',
        emerald: 'border-emerald-500/30 bg-emerald-500/12 text-[#34d399]',
        amber: 'border-amber-500/30 bg-amber-500/12 text-[#fbbf24]',
        destructive: 'border-red-500/35 bg-red-500/10 text-red-300',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export const Badge: React.FC<BadgeProps> = ({ className, variant, ...props }) => (
  <span className={cn(badgeVariants({ variant, className }))} {...props} />
);
