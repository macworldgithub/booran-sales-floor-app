import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { fetchApi } from '../services/api';

type AssignmentAlert = {
  _id: string;
  title: string;
  customer: string;
  dealership: string;
  lead_id: string;
  assigned_by_name?: string;
  createdAt: string;
};

export function useAssignmentAlerts(rooftop: string, enabled: boolean) {
  const [feed, setFeed] = useState<{ rooftop: string; items: AssignmentAlert[]; total: number; error?: string }>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => { if (AppState.currentState === 'active') refresh(); }, 15000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetchApi<AssignmentAlert[]>(`/lead-alerts?kind=lead_assignment&unread=true&limit=10&rooftop=${encodeURIComponent(rooftop)}`, { signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted) setFeed({ rooftop, items: result.data || [], total: result.pagination?.total || 0 });
      }).catch(() => {
        if (!controller.signal.aborted) setFeed(previous => ({ items: [], total: 0, ...(previous?.rooftop === rooftop ? previous : {}), rooftop, error: 'Unable to load assignments.' }));
      });
    return () => controller.abort();
  }, [enabled, rooftop, revision]);

  const current = enabled && feed?.rooftop === rooftop ? feed : null;
  return { items: current?.items || [], total: current?.total || 0, error: current?.error, refresh,
    read: async (id: string) => {
      try {
        await fetchApi(`/lead-alerts/${encodeURIComponent(id)}/read?rooftop=${encodeURIComponent(rooftop)}`, { method: 'PATCH', body: '{}' });
        setFeed(previous => previous?.rooftop === rooftop && previous.items.some(item => item._id === id)
          ? { ...previous, items: previous.items.filter(item => item._id !== id), total: previous.total - 1 } : previous);
      } finally {
        refresh();
      }
    },
  };
}
