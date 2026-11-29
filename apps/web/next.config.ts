import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  output: "export",
  transpilePackages: ["@tracel/timeline", "@tracel/quota"],
};
export default config;
