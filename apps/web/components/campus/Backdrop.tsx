"use client";
import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';
import { backdrop } from '@/lib/pictures';
import CampusMap, { COLLEGE_GATE } from './CampusMap';

type Props = { mode: 'drift' | 'gate' };

// phones (several megabytes of models for a backdrop) and people who ask for less motion get the flat map
const wantsFlat = () => ['(pointer: coarse)', '(prefers-reduced-motion: reduce)'].some((q) => window.matchMedia(q).matches);

const FlatBackdrop = ({ mode }: Props) => <CampusMap mode={mode} focus={COLLEGE_GATE} />;

/** The campus behind the landing and sign-in pages. The 3D view (and three.js with it) loads after the page itself. */
const Backdrop = dynamic<Props>(() => backdrop<ComponentType<Props>>(wantsFlat(), () => import('./Campus3D').then((m) => m.default), FlatBackdrop), {
  ssr: false,
  loading: () => <div aria-hidden className="absolute inset-0 bg-[#9fc3dc]" />,
});
export default Backdrop;
