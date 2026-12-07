'use client';
import { Guard } from '@/lib/auth';
import { Header } from '@/components/ui';
import EndOfDay from '@/components/EndOfDay';

export default function Page() {
  return <><Header /><Guard roles={['front_desk', 'manager', 'owner']}><main><p className="eyebrow">My day</p><EndOfDay /></main></Guard></>;
}
