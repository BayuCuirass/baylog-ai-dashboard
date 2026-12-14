"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Halaman ini sudah digabung ke dashboard utama (tab "Viral Clip Finder").
// Redirect biar link lama tidak nyasar ke halaman terpisah.
export default function ViralClipPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/");
  }, [router]);

  return null;
}