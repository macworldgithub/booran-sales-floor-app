import { useEffect, useState } from 'react';
import { AppState, Linking, StyleSheet, Text, View } from 'react-native';
import { fetchApi } from '../../services/api';
import { WorkflowButton } from './WorkflowControls';

type PriceAlert = { id: string; leadId: string; dealership: string; rego?: string; vehicle: string; reviewUrl?: string };

export function TradePriceBanner({ onOpenLead }: { onOpenLead: (leadId: string) => Promise<void> }) {
  const [feed, setFeed] = useState<{ items: PriceAlert[]; total: number }>();
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const load = () => fetchApi<{ items: PriceAlert[]; total: number }>('/appraisals/prices-received', { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted && result.data) setFeed(result.data); }).catch(() => {});
    void load();
    const timer = setInterval(() => { if (AppState.currentState === 'active') void load(); }, 15000);
    const resume = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => { controller.abort(); clearInterval(timer); resume.remove(); };
  }, []);

  const latest = feed?.items[0];
  if (!feed || !latest) return null;
  const open = async () => {
    setError('');
    try {
      if (latest.reviewUrl) await Linking.openURL(latest.reviewUrl);
      else await onOpenLead(latest.leadId);
    } catch { setError('Unable to open this trade-in. Try again.'); }
  };
  return <View style={styles.banner}>
    <Text accessibilityLiveRegion="polite" style={styles.title}>Trade-in price received</Text>
    <Text style={styles.text}>{feed.total} {feed.total === 1 ? 'trade-in needs' : 'trade-ins need'} manager review.</Text>
    <Text style={styles.text} numberOfLines={2}>{latest.vehicle}{latest.rego ? ` · ${latest.rego}` : ''} · {latest.dealership}</Text>
    <WorkflowButton label={latest.reviewUrl ? 'Review pricing' : 'Open trade-in customer'} primary onPress={() => void open()} />
    {!!error && <Text accessibilityRole="alert" style={styles.text}>{error}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  banner: { marginHorizontal: 12, marginTop: 8, padding: 12, gap: 4, backgroundColor: '#fffbeb', borderColor: '#fbbf24', borderWidth: 2, borderRadius: 12 },
  title: { color: '#451a03', fontWeight: '800', fontSize: 18 },
  text: { color: '#451a03', fontSize: 14 },
});
