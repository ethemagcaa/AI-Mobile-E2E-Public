import React from 'react';
import { LucideIcon, Info } from 'lucide-react';

interface MockPageViewProps {
  title: string;
  icon: LucideIcon;
  desc: string;
  badge?: string;
}

export const MockPageView: React.FC<MockPageViewProps> = ({
  title,
  icon: Icon,
  desc,
  badge = 'V0.3 Yol Haritası',
}) => {
  return (
    <div className="flex flex-col items-center justify-center h-full animate-fade-in text-center p-8 select-none">
      <div className="w-20 h-20 rounded-2xl bg-[#1f2833] border border-[#303c4a] flex items-center justify-center text-[#66fcf1] mb-6 shadow-xl">
        <Icon size={40} className="opacity-90" />
      </div>
      <h2 className="text-2xl font-bold text-white mb-2">{title}</h2>
      <p className="text-[#8a95a5] max-w-md text-xs leading-relaxed mb-6">{desc}</p>
      <div className="flex items-center gap-2 px-4 py-2 border border-[#303c4a] rounded-lg bg-[#1f2833] text-xs text-gray-300 font-mono">
        <Info size={14} className="text-[#66fcf1]" />
        <span>
          <strong className="text-[#66fcf1]">{badge}:</strong> Bu özellik sonraki sürümde aktif olacaktır.
        </span>
      </div>
    </div>
  );
};
