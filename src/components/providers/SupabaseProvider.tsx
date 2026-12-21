'use client';

import { createClient } from '@/lib/supabase/client';
import { useState, useEffect, useMemo } from 'react';

export function SupabaseProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [isLoading, setIsLoading] = useState(true);
  const supabase = useMemo(() => createClient(), []);

  useEffect(() => {
    const initializeSupabase = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        setIsLoading(false);
      } catch (error) {
        console.error('Error initializing Supabase:', error);
        setIsLoading(false);
      }
    };

    initializeSupabase();
  }, []);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        Loading...
      </div>
    );
  }

  return <>{children}</>;
}