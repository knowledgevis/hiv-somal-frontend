import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HIV-SOMAL Experiment Manager",
  description: "Manage HIV-SOMAL research experiments and files.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}