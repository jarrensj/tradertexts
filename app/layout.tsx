import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TraderTexts",
  description:
    "Crypto prices, market caps and price alerts by text. Text a coin, a stock ticker or a Robinhood Chain token address and get the latest price back.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      {/* A column, so each page fills the space above the footer. */}
      <body className="flex min-h-screen flex-col">
        {children}
        <footer className="px-4 py-6 text-center text-xs opacity-60">
          Not financial advice. Prices, alerts and other information come from
          third parties and may be delayed, incomplete or wrong. Trading
          involves risk: you&apos;re responsible for your own decisions, and
          TraderTexts isn&apos;t responsible for any losses. Data provided by{" "}
          {/* CoinMarketCap's API terms require this exact credit and link. */}
          <a
            href="https://coinmarketcap.com"
            target="_blank"
            rel="noopener"
            className="underline"
          >
            CoinMarketCap.com
          </a>
          .
        </footer>
      </body>
    </html>
  );
}
