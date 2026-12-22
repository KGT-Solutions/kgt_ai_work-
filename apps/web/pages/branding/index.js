import Head from 'next/head';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { BrandingStudio } from '../../components/orb/branding';

// Bot branding & theme — three chat-widget designs built from the tenant's logo
// and brand colour; apply one and it goes live on the website. Wired to the real
// /branding API via BrandingStudio.
export default function BrandingPage() {
  return (
    <>
      <Head><title>Branding · Orb</title></Head>
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-3 lg:gap-7">
        <div>
          <h1 className="orb-page-title text-orb-ink">Branding &amp; theme</h1>
          <p className="mt-1 orb-body text-orb-secondary">Three chat-widget designs built from your logo and brand colour. Apply one and it goes live on your website.</p>
        </div>
        <BrandingStudio />
      </div>
    </>
  );
}

BrandingPage.getLayout = orbLayout;
