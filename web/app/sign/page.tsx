import { Suspense } from 'react';
import { SignRulebook } from './sign-rulebook';

export default function SignPage() {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <SignRulebook />
    </Suspense>
  );
}
