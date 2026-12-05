import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Allow large multipart uploads (SelfTest ZIPs, Release ZIP/video, Chunker worlds)
    // without vinext's progressive server-action probe rejecting >1MB POSTs with 413.
    serverActions: {
      bodySizeLimit: "512mb",
    },
  },
};

export default nextConfig;
