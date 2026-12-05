import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Projexa — Work, together",
  description: "A clear place for teams to move work forward.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
