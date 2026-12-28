"use client";

import Script from "next/script";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { sendFirstPartyEvent, trackGaEvent } from "@/lib/analytics-client";
import { getGaMeasurementId, isIgnoredAnalyticsPath } from "@/lib/analytics";

const measurementId = getGaMeasurementId();

export function SiteAnalytics() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (!pathname || isIgnoredAnalyticsPath(pathname)) return;
    const query = searchParams.toString();
    const pagePath = query ? `${pathname}?${query}` : pathname;
    const pageLocation = window.location.href;

    trackGaEvent("page_view", {
      page_path: pagePath,
      page_location: pageLocation,
      page_title: document.title,
    });
    sendFirstPartyEvent("page_view", pagePath);
  }, [pathname, searchParams]);

  if (!measurementId) return null;

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}`}
        strategy="afterInteractive"
      />
      <Script id="ga4-init" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          window.gtag = gtag;
          gtag('js', new Date());
          gtag('config', '${measurementId}', { send_page_view: false });
        `}
      </Script>
    </>
  );
}
