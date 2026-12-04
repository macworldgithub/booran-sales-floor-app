import React, { useRef, useState } from 'react';
import { Alert, Image, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Lead } from '../../types';
import { authorisedImage, inventoryApi, leadApi } from '../../services/api';
import { uploadMedia } from '../../services/media';
import { Appraisal, Deal, Delivery, PPSR, VehicleInfo, canUseTrade, workflows } from '../../services/workflows';
import { useAuth } from '../../context/AuthContext';
import { WorkflowButton, WorkflowField, workflowStyles as styles } from '../common/WorkflowControls';
import { Signature, SignaturePad } from './SignaturePad';

type Panel = 'profile' | 'appraisal' | 'trade' | 'history' | 'deal' | 'delivery' | 'task';
type Section = { section: string; condition: string; notes: string; photoIds: string[]; suggestions: string[] };
const sides = [['front','Front three-quarter'], ['right','Right side'], ['rear','Rear'], ['left','Left side'], ['interior','Interior'], ['odometer','Odometer'], ['damage','Damage or condition close-up'], ['tyres','Tyres']];
const melbourneTime = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', dateStyle: 'medium', timeStyle: 'short' });
const formatMelbourne = (value: string) => {
  const time = Date.parse(value);
  return Number.isFinite(time) ? ` · ${melbourneTime.format(time)} Melbourne time` : '';
};
const specLabel = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, letter => letter.toUpperCase());
const blankSections = () => sides.map(([section]) => ({ section, condition: 'unchecked', notes: '', photoIds: [], suggestions: [] }));
const requestId = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
  const random = Math.floor(Math.random() * 16);
  return (char === 'x' ? random : (random & 3) | 8).toString(16);
});

export function CustomerWorkflows({ lead, onUpdate, onOpenLead, onDrawing }: {
  lead: Lead; onUpdate: (lead: Lead) => void; onOpenLead: (lead: Lead) => void; onDrawing: (drawing: boolean) => void;
}) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<Panel>('profile');
  const [deals, setDeals] = useState<Deal[]>([]);
  const [appraisals, setAppraisals] = useState<Appraisal[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [related, setRelated] = useState<{ contacts: Lead[]; duplicates: Lead[]; merged: Lead[] }>({ contacts: [], duplicates: [], merged: [] });
  const [name, setName] = useState(lead.name);
  const [email, setEmail] = useState(lead.email || '');
  const [business, setBusiness] = useState(lead.business_name || '');
  const [vehicle, setVehicle] = useState<VehicleInfo>({ rego: lead.tradeIn?.rego, vin: lead.tradeIn?.vin, make: lead.tradeIn?.make, model: lead.tradeIn?.model, year: lead.tradeIn?.year });
  const [regoState, setRegoState] = useState('VIC');
  const [sections, setSections] = useState<Section[]>(blankSections);
  const [side, setSide] = useState(0);
  const [licence, setLicence] = useState('');
  const [internalDrive, setInternalDrive] = useState('');
  const [loanSigner, setLoanSigner] = useState('');
  const [loanTerms, setLoanTerms] = useState('');
  const [signature, setSignature] = useState<Signature>([]);
  const [stockNumber, setStockNumber] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [cost, setCost] = useState('');
  const [appraisalId, setAppraisalId] = useState('');
  const [dealId, setDealId] = useState('');
  const [when, setWhen] = useState('');
  const [notes, setNotes] = useState('');
  const [notesSummary, setNotesSummary] = useState('');
  const [analysing, setAnalysing] = useState(0);
  const [task, setTask] = useState('');
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tradeCheck, setTradeCheck] = useState<PPSR>();
  const [reviewTrade, setReviewTrade] = useState(false);
  const [issuedQuote, setIssuedQuote] = useState<{ id: string; reference: string }>();
  const tradeRequest = useRef('');
  const quoteRequest = useRef<{ key: string; id: string } | undefined>(undefined);

  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try { await operation(); } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  };
  const refresh = async () => {
    const [workflow, matches] = await Promise.all([workflows.customer(lead._id), workflows.related(lead._id)]);
    setAppraisals(workflow.data?.appraisals || []);
    setDeals(workflow.data?.deals || []);
    setDeliveries(workflow.data?.deliveries || []);
    if (matches.data) setRelated(matches.data);
  };
  const openPanel = (value: Panel) => {
    setPanel(value);
    setNotes('');
    setNotesSummary('');
    setWhen('');
    setNotice('');
    setError('');
    setPhoto('');
  };
  const date = (input: string) => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(input.trim())) {
      throw new Error('Enter an ISO date and time with timezone, for example 2026-12-01T10:00+11:00.');
    }
    return new Date(input.trim()).toISOString();
  };
  const updateSection = (next: Partial<Section>) => setSections(items => items.map((item, index) => index === side ? { ...item, ...next } : item));
  const capture = async (target: 'walkaround' | 'licence', fromGallery = false) => {
    if (!fromGallery) {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) throw new Error('Allow camera access to capture an inspection photo.');
    }
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7,
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible };
    const result = fromGallery ? await ImagePicker.launchImageLibraryAsync(options) : await ImagePicker.launchCameraAsync(options);
    if (result.canceled) return;
    const media = await uploadMedia(lead._id, result.assets[0], target === 'licence' ? 'licence' : 'inspection');
    if (target === 'licence') setLicence(media.id);
    else {
      updateSection({ photoIds: [...sections[side].photoIds, media.id] });
      if (panel === 'trade') {
        setAnalysing(value => value + 1);
        void workflows.suggestDamage(lead._id, media.id).then(({ data }) => {
          if (data) setSections(items => items.map(item => item.photoIds.includes(media.id)
            ? { ...item, suggestions: [...item.suggestions, data.notes] } : item));
        }).catch(() => {}).finally(() => setAnalysing(value => value - 1));
      }
    }
  };
  const lookup = () => run(async () => {
    const result = await workflows.lookup(vehicle.rego || '', lead.dealership, regoState);
    if (result.data) setVehicle({ ...result.data, year: result.data.year || undefined });
  });
  async function readTradeVehicle(byVin: boolean) {
    const result = await workflows.tradeLookup(lead.dealership, regoState, byVin ? { vin: vehicle.vin || '' } : { rego: vehicle.rego || '' });
    if (!result.data) throw new Error('No vehicle was found. Confirm the registration or VIN.');
    const { ppsr: ppsrResult, ...data } = result.data;
    setVehicle(previous => ({ ...previous, ...data, year: data.year || previous.year, odometer: data.odometer ?? previous.odometer }));
    setTradeCheck(ppsrResult);
  }
  const tradeLookup = (byVin: boolean) => run(() => readTradeVehicle(byVin));
  const ppsr = (target: { appraisalId?: string; dealId?: string }) => run(async () => {
    const result = await workflows.ppsr(lead._id, target);
    await refresh();
    if (result.data?.status === 'error') setError(result.data.error || 'PPSR could not be completed.');
    else setNotice(`PPSR result: ${result.data?.status}`);
  });
  const ppsrLabel = (value?: PPSR) => value ? `PPSR ${value.status}${value.reference ? ` · ${value.reference}` : ''}` : 'PPSR not checked';
  const contactButton = (contact: Lead) => <WorkflowButton key={contact._id} label={contact.name} onPress={() => onOpenLead(contact)} />;
  const photoButton = (id: string, label: string) => <WorkflowButton key={id} label={photo === id ? 'Hide photo' : label} onPress={() => setPhoto(photo === id ? '' : id)} />;
  const field = (key: 'rego' | 'vin' | 'make' | 'model' | 'variant' | 'colour' | 'transmission' | 'fuel', label: string) =>
    <WorkflowField label={label} value={vehicle[key] || ''} onChangeText={value => {
      const identity = key === 'vin' || key === 'rego';
      setVehicle(previous => ({ ...previous, [key]: identity ? value.toUpperCase() : value, ...(identity ? { riskFlags: undefined, wovr_status: undefined, vehicle_specifications: undefined } : {}) }));
      if (identity) { setTradeCheck(undefined); setReviewTrade(false); }
    }} />;
  const section = sections[side];
  const photoCount = sections.reduce((total, item) => total + item.photoIds.length, 0);
  const anglesCaptured = sections.filter(item => item.photoIds.length > 0).length;
  const tradeReady = Boolean(vehicle.vin && vehicle.year && vehicle.make && vehicle.model && vehicle.odometer !== undefined);
  async function saveAppraisal(submitForValuation: boolean) {
    if (submitForValuation && (!tradeReady || anglesCaptured < sides.length || analysing)) throw new Error('Confirm the vehicle details and attach one photo for each of the eight required views.');
    if (submitForValuation && !notes.trim() && !sections.some(item => item.notes.trim() || item.suggestions.some(Boolean))) {
      throw new Error('Review the photos and add condition notes before submitting.');
    }
    if (submitForValuation && !tradeRequest.current) tradeRequest.current = requestId();
    await workflows.appraisal(lead._id, {
      ...vehicle, notes, walkaround: sections, licencePhotoId: licence || undefined,
      internalDrive: internalDrive ? { when: date(internalDrive) } : undefined,
      loanCar: loanSigner ? { signer: loanSigner, terms: loanTerms, signature } : undefined,
      ...(submitForValuation ? { submitForValuation: true, requestId: tradeRequest.current } : {}),
    });
    await refresh();
    setSections(blankSections()); setSide(0); setReviewTrade(false); tradeRequest.current = '';
    setLicence(''); setInternalDrive(''); setLoanSigner(''); setLoanTerms(''); setSignature([]); setNotes(''); setNotesSummary('');
    setNotice(submitForValuation ? 'Trade-in submitted for valuation.' : 'Inspection saved.');
  }
  async function createQuote() {
    const result = await inventoryApi.getVehicles({ rooftop: lead.dealership, search: stockNumber.trim(), limit: 20 });
    const stock = result.data?.find(item => item.stockNumber.toLowerCase() === stockNumber.trim().toLowerCase());
    if (!stock) throw new Error('Enter an exact stock number at this dealership.');
    const expectedPriceCents = Math.round(Number(stock.advertisedPrice) * 100);
    if (!Number.isSafeInteger(expectedPriceCents) || expectedPriceCents <= 0) throw new Error('This vehicle needs an advertised price.');
    if (appraisalId && !appraisals.some(item => item._id === appraisalId && canUseTrade(item))) throw new Error('Choose an approved trade-in.');
    const data = { leadId: lead._id, expectedPriceCents, trade: appraisalId ? { appraisalId } : undefined, notes };
    const key = JSON.stringify({ stock: stock._id, ...data });
    if (quoteRequest.current?.key !== key) quoteRequest.current = { key, id: requestId() };
    const quote = await workflows.quote(stock._id, { ...data, requestId: quoteRequest.current.id });
    if (!quote.data) throw new Error('Unable to load the issued quote.');
    setIssuedQuote(quote.data);
    setNotice(`${quote.data.reference} saved to the customer's quote history.`);
  }

  return <View style={styles.card}>
    <Text style={styles.title}>Customer workflows</Text>
    <WorkflowButton label={open ? 'Hide workflows' : 'Open workflows'} disabled={busy} onPress={() => {
      setOpen(!open);
      if (!open) void run(refresh);
    }} />
    {open && <>
      <WorkflowButton label="New Trade-In" primary selected={panel === 'trade'} disabled={busy} onPress={() => { if (panel !== 'trade') openPanel('trade'); }} />
      <View style={styles.row}>
        {([['profile', 'Profile'], ['appraisal', 'I-Appraise'], ['history', 'Trade-in history'], ['deal', 'Deals'], ['delivery', 'Delivery']] as const).map(([id, label]) =>
          <WorkflowButton key={id} label={label} disabled={busy || panel === id} onPress={() => openPanel(id)} />)}
        {user?.canAllocate && <WorkflowButton label="Manager task" disabled={busy || panel === 'task'} onPress={() => openPanel('task')} />}
      </View>
      {panel === 'profile' && <View style={styles.group}>
        <WorkflowField label="Customer name" value={name} onChangeText={setName} />
        <WorkflowField label="Email" value={email} onChangeText={setEmail} />
        <WorkflowField label="Business name (optional)" value={business} onChangeText={setBusiness} />
        <WorkflowButton label="Save profile" disabled={busy} onPress={() => run(async () => {
          const result = await leadApi.updateLead(lead._id, { customer_name: name, customer_email: email, business_name: business });
          if (result.data) onUpdate(result.data);
          await refresh();
          setNotice('Profile saved.');
        })} />
        {!!related.contacts.length && <Text style={styles.label}>Business contacts</Text>}
        {related.contacts.map(contactButton)}
        {!!related.merged.length && <Text style={styles.label}>Merged enquiries</Text>}
        {related.merged.map(contactButton)}
        {user?.canAllocate && related.duplicates.map(duplicate => <WorkflowButton key={duplicate._id} disabled={busy}
          label={`Merge ${duplicate.name} into this profile`} onPress={() => Alert.alert(
            'Merge duplicate prospect?', 'The enquiry and its history stay linked to this profile.',
            [{ text: 'Cancel', style: 'cancel' }, { text: 'Merge', onPress: () => run(async () => { await workflows.merge(lead._id, duplicate._id); await refresh(); }) }],
          )} />)}
      </View>}
      {(panel === 'appraisal' || panel === 'trade' || panel === 'deal') && <View style={styles.group}>
        {field('rego', 'Registration')}
        <WorkflowField label="Registration state" value={regoState} onChangeText={value => {
          setRegoState(value);
          setTradeCheck(undefined); setReviewTrade(false);
          setVehicle(previous => ({ ...previous, wovr_status: undefined, riskFlags: undefined }));
        }} />
        <WorkflowButton label="Look up registration" disabled={busy || !vehicle.rego} onPress={panel === 'trade' ? () => tradeLookup(false) : lookup} />
        {field('vin', 'VIN')}
        {panel === 'trade' && <WorkflowButton label="Look up VIN" disabled={busy || !vehicle.vin} onPress={() => tradeLookup(true)} />}
        {panel === 'trade' && tradeCheck && <View style={styles.group}>
          <Text style={styles.label}>Lookup outcome</Text>
          <Text style={styles.text}>{tradeCheck.status === 'error' ? 'PPSR unavailable' : ppsrLabel(tradeCheck)}</Text>
          <Text style={styles.text}>WOVR {vehicle.wovr_status === 'recorded' ? 'write-off recorded' : vehicle.wovr_status === 'clear' ? 'no write-off recorded' : 'unavailable'}</Text>
        </View>}
        {field('make', 'Make')}
        {field('model', 'Model')}
        <WorkflowField label="Year" numeric value={vehicle.year ? String(vehicle.year) : ''} onChangeText={value => setVehicle(previous => ({ ...previous, year: Number(value) || undefined }))} />
        {panel === 'trade' && <>
          {field('variant', 'Variant')}{field('colour', 'Colour')}{field('transmission', 'Transmission')}{field('fuel', 'Fuel')}
          <WorkflowField label="Confirm odometer (km)" numeric value={vehicle.odometer === undefined ? '' : String(vehicle.odometer)}
            onChangeText={value => setVehicle(previous => ({ ...previous, odometer: value.trim() ? Number(value) : undefined }))} />
        </>}
        <WorkflowField label={panel === 'deal' ? 'Deal notes' : 'Staff condition notes'} value={notes} onChangeText={setNotes} />
      </View>}
      {(panel === 'appraisal' || panel === 'trade') && !(panel === 'trade' && reviewTrade) && <View style={styles.group}>
        <Text style={styles.label}>Walk-around inspection</Text>
        <View style={styles.row}>
          {sides.map(([key, label], index) => <WorkflowButton key={key} label={label} disabled={busy || side === index} onPress={() => { setSide(index); setReviewTrade(false); }} />)}
        </View>
        <Text style={styles.text}>{panel === 'trade' ? `Photo ${side + 1} of ${sides.length} · ${sides[side][1]}` : section.section} · {section.condition} · {section.photoIds.length} photos</Text>
        <View style={styles.row}>
          <WorkflowButton label="Clear" onPress={() => updateSection({ condition: 'clear' })} disabled={busy} />
          <WorkflowButton label="Mark damage" onPress={() => updateSection({ condition: 'damage' })} disabled={busy} />
          <WorkflowButton label="Capture photo" onPress={() => run(() => capture('walkaround'))} disabled={busy || section.photoIds.length >= 2} />
          <WorkflowButton label="Choose from gallery" onPress={() => run(() => capture('walkaround', true))} disabled={busy || section.photoIds.length >= 2} />
          <WorkflowButton label="Suggest damage from last photo" disabled={busy || !section.photoIds.length} onPress={() => run(async () => {
            const result = await workflows.suggestDamage(lead._id, section.photoIds[section.photoIds.length - 1]);
            if (result.data) {
              updateSection({ condition: result.data.condition, notes: result.data.notes });
              setNotice('Review the AI suggestion and adjust the condition or notes before saving.');
            }
          })} />
        </View>
        <WorkflowField label={`${section.section} condition notes`} value={section.notes} onChangeText={value => updateSection({ notes: value })} />
        {panel === 'trade' ? <>
          {section.photoIds.map((id, index) => <View style={styles.row} key={id}>
            {photoButton(id, `Review photo ${index + 1}`)}
            <WorkflowButton label="Remove photo" disabled={busy} onPress={() => { updateSection({ photoIds: section.photoIds.filter(item => item !== id), suggestions: [] }); setReviewTrade(false); }} />
          </View>)}
          <Text accessibilityLiveRegion="polite" style={styles.text}>{anglesCaptured} of {sides.length} required views photographed · {photoCount} photos attached</Text>
          <View style={styles.row}>
            {side > 0 && <WorkflowButton label="Previous photo" disabled={busy} onPress={() => setSide(side - 1)} />}
            {side < sides.length - 1 && <WorkflowButton label="Next view" primary disabled={busy} onPress={() => setSide(side + 1)} />}
            <WorkflowButton label="Review trade-in" primary={side === sides.length - 1} disabled={busy} onPress={() => { setPhoto(''); setReviewTrade(true); }} />
          </View>
        </> : <>
        <WorkflowButton label={licence ? 'Replace licence photo' : 'Scan licence photo'} onPress={() => run(() => capture('licence'))} disabled={busy} />
        <WorkflowField label="Internal test drive time (optional, ISO with timezone)" value={internalDrive} onChangeText={setInternalDrive} />
        <WorkflowField label="Loan-car signer (optional)" value={loanSigner} onChangeText={setLoanSigner} />
        {!!loanSigner && <>
          <WorkflowField label="Loan-car terms shown to signer" value={loanTerms} onChangeText={setLoanTerms} />
          <SignaturePad onChange={setSignature} onDrawing={onDrawing} />
        </>}
        <WorkflowButton label="Save inspection" disabled={busy || (!vehicle.rego && !vehicle.vin)} onPress={() => run(() => saveAppraisal(false))} />
        </>}
      </View>}
      {panel === 'trade' && reviewTrade && <View style={styles.group}>
        <Text style={styles.label}>Review trade-in</Text>
        <Text style={styles.text}>{[vehicle.year, vehicle.make, vehicle.model, vehicle.variant].filter(Boolean).join(' ')} · {vehicle.odometer ?? '—'} km</Text>
        <Text style={styles.text}>Attached to {lead.name} · {lead.dealership}</Text>
        {Object.entries(vehicle.vehicle_specifications || {}).map(([key, value]) => <Text key={key} style={styles.text}>{specLabel(key)} · {value}</Text>)}
        <View style={styles.row}>{sections.flatMap((item, index) => item.photoIds.map((id, photoIndex) => photoButton(id, `${sides[index][1]} ${photoIndex + 1}`)))}</View>
        {!!photo && <Image accessibilityLabel="Private inspection photo" resizeMode="contain" style={{ width: '100%', height: 230 }}
          source={authorisedImage(`/leads/${lead._id}/media/${photo}/content`)} />}
        <Text style={styles.label}>AI condition summary</Text>
        {sections.some(item => item.suggestions.some(Boolean))
          ? sections.map(item => item.suggestions.filter(Boolean).map((summary, index) => <Text key={`${item.section}:${index}`} style={styles.text}>{item.section} · {summary}</Text>))
          : <Text style={styles.text}>Add your condition assessment if photo analysis is pending or unavailable.</Text>}
        {(!tradeReady || anglesCaptured < sides.length) && <Text style={styles.text}>Confirm the vehicle details and attach one photo for each of the eight required views.</Text>}
        {analysing > 0 && <Text accessibilityLiveRegion="polite" style={styles.text}>Waiting for photo analysis…</Text>}
        <WorkflowField label="Staff notes (type or use the keyboard microphone)" value={notes} onChangeText={value => { setNotes(value); setNotesSummary(''); }} />
        <WorkflowButton label="Summarise notes" disabled={busy || !notes.trim()} onPress={() => run(async () => {
          const result = await workflows.summariseTradeNotes(lead._id, notes);
          setNotesSummary(result.data?.summary || '');
        })} />
        {!!notesSummary && <><Text style={styles.text}>{notesSummary}</Text><WorkflowButton label="Use summary" disabled={busy}
          onPress={() => { setNotes(notesSummary); setNotesSummary(''); }} /></>}
        <View style={styles.row}>
          <WorkflowButton label="Back to photos" disabled={busy} onPress={() => setReviewTrade(false)} />
          <WorkflowButton label="Submit for valuation" primary disabled={busy || !tradeReady || anglesCaptured < sides.length || analysing > 0} onPress={() => run(async () => {
            if (!tradeCheck) await readTradeVehicle(true);
            await saveAppraisal(true);
          })} />
        </View>
      </View>}
      {panel === 'history' && <View style={styles.group}>
        <Text style={styles.label}>Trade-ins linked to this customer</Text>
        {!appraisals.length && <Text style={styles.text}>No trade-ins recorded.</Text>}
        {appraisals.map(row => <View key={row._id} style={styles.group}>
          <Text style={styles.label}>{[row.rego || row.vin, row.make, row.model].filter(Boolean).join(' · ')}</Text>
          <Text style={styles.text}>{ppsrLabel(row.ppsr)} {row.notes || ''}</Text>
          {row.valuation && <Text style={styles.text}>Approved allowance · ${(row.valuation.amount_cents / 100).toFixed(2)}{formatMelbourne(row.valuation.valued_at)}</Text>}
          {Object.entries(row.vehicle_specifications || {}).map(([key, value]) => <Text key={key} style={styles.text}>{specLabel(key)} · {value}</Text>)}
          {row.submitted_for_valuation_at && !row.valuation && <Text style={styles.text}>Awaiting valuation</Text>}
          {deals.some(deal => deal.appraisal_id === row._id && deal.status !== 'cancelled')
            ? <Text style={styles.text}>Linked to a deal</Text>
            : canUseTrade(row) && <WorkflowButton label="Push to Deal" primary disabled={busy} onPress={() => {
              setVehicle({}); setStockNumber(''); setAppraisalId(row._id); openPanel('deal');
            }} />}
          {!!row.ai_summary && <Text style={styles.text}>{row.ai_summary}</Text>}
          {row.internalDrive && <Text style={styles.text}>Test drive · {new Date(row.internalDrive.when).toLocaleString()} · {row.internalDrive.driver}</Text>}
          {row.loanCar && <Text style={styles.text}>Loan-car form signed by {row.loanCar.signer}</Text>}
          {row.inspection?.map(item => <View key={item.section}>
            <Text style={styles.text}>{item.section} · {item.condition} {item.notes}</Text>
            {item.photos.map(image => photoButton(image.id, image.name))}
          </View>)}
          {row.licence?.map(image => photoButton(image.id, 'View licence photo'))}
          <WorkflowButton label="Check PPSR" disabled={busy || !row.vin} onPress={() => ppsr({ appraisalId: row._id })} />
        </View>)}
        {!!photo && <Image accessibilityLabel="Private inspection photo" resizeMode="contain" style={{ width: '100%', height: 230 }}
          source={authorisedImage(`/leads/${lead._id}/media/${photo}/content`)} />}
      </View>}
      {panel === 'deal' && <View style={styles.group}>
        <WorkflowField label="Stock number (for inventory vehicles)" value={stockNumber} onChangeText={setStockNumber} />
        <WorkflowField label="Sale price in AUD" value={salePrice} onChangeText={setSalePrice} numeric />
        {user?.viewCost && <WorkflowField label="Cost in AUD" value={cost} onChangeText={setCost} numeric />}
        <Text style={styles.label}>Link appraisal</Text>
        <View style={styles.row}>
          <WorkflowButton label="No trade-in" disabled={busy || !appraisalId} onPress={() => setAppraisalId('')} />
          {appraisals.filter(row => canUseTrade(row) || !row.submitted_for_valuation_at).map(row => <WorkflowButton key={row._id}
            label={`${row.rego || row.vin || 'Inspection'}${row.valuation ? ` · $${(row.valuation.amount_cents / 100).toFixed(2)}` : ''}`}
            disabled={busy || appraisalId === row._id} onPress={() => setAppraisalId(row._id)} />)}
        </View>
        <WorkflowButton label="Register deal" disabled={busy || !stockNumber.trim() && !vehicle.vin ||
          Boolean(appraisalId && deals.some(deal => deal.appraisal_id === appraisalId && deal.status !== 'cancelled'))} onPress={() => run(async () => {
          await workflows.deal(lead._id, {
            ...vehicle, stockNumber, appraisalId: appraisalId || undefined, withoutAppraisal: !appraisalId, notes,
            salePrice: salePrice.trim() ? Number(salePrice) : undefined,
            cost: user?.viewCost && cost.trim() ? Number(cost) : undefined,
          });
          await refresh();
          setStockNumber(''); setAppraisalId(''); setNotes(''); setSalePrice(''); setCost('');
          setNotice('Deal registered.');
        })} />
        <WorkflowButton label="Generate vehicle quote" disabled={busy || !stockNumber.trim()} onPress={() => run(createQuote)} />
        {issuedQuote && <WorkflowButton label={`Preview ${issuedQuote.reference}`} disabled={busy} onPress={() => run(() => workflows.previewQuote(issuedQuote.id, issuedQuote.reference))} />}
        {deals.map(row => <View key={row._id} style={styles.group}>
          <Text style={styles.label}>{[row.stockNumber, row.make, row.model, row.status].filter(Boolean).join(' · ')}</Text>
          <Text style={styles.text}>{ppsrLabel(row.ppsr)}</Text>
          {row.sale_price_cents !== undefined && <Text style={styles.text}>Sale price · ${(row.sale_price_cents / 100).toFixed(2)}</Text>}
          {row.trade_allowance_cents != null && <Text style={styles.text}>Approved trade allowance · ${(row.trade_allowance_cents / 100).toFixed(2)}</Text>}
          {row.gross_cents !== undefined && <Text style={styles.text}>Gross · ${(row.gross_cents / 100).toFixed(2)}</Text>}
          {row.appraisal_ppsr && <Text style={styles.text}>Appraisal · {ppsrLabel(row.appraisal_ppsr)}</Text>}
          {row.export_reference && <Text style={styles.text}>DMS reference · {row.export_reference}</Text>}
          <View style={styles.row}>
            <WorkflowButton label="Check PPSR" disabled={busy || !row.vin} onPress={() => ppsr({ dealId: row._id })} />
            {user?.canAllocate && row.status !== 'cancelled' && !row.export_reference && <WorkflowButton label="Submit to DMS" disabled={busy} onPress={() => run(async () => {
              await workflows.exportDeal(row._id);
              await refresh();
              setNotice('Deal accepted by the DMS.');
            })} />}
            {user?.canAllocate && row.status === 'registered' && ['completed', 'cancelled'].map(status =>
              <WorkflowButton key={status} label={status === 'completed' ? 'Complete deal' : 'Cancel deal'} disabled={busy} onPress={() => run(async () => {
                await workflows.dealStatus(row._id, status);
                await refresh();
                const result = await leadApi.getLead(lead._id);
                if (result.data) onUpdate(result.data);
              })} />)}
          </View>
        </View>)}
      </View>}
      {panel === 'delivery' && <View style={styles.group}>
        <Text style={styles.label}>Select a completed deal</Text>
        {deals.filter(row => row.status === 'completed').map(row =>
          <WorkflowButton key={row._id} label={[row.stockNumber, row.make, row.model].filter(Boolean).join(' ') || 'Completed deal'} disabled={busy || dealId === row._id} onPress={() => setDealId(row._id)} />)}
        <WorkflowField label="Delivery time (ISO with timezone)" value={when} onChangeText={setWhen} />
        <WorkflowField label="Delivery notes" value={notes} onChangeText={setNotes} />
        <WorkflowButton label="Book delivery" disabled={busy || !dealId || !when} onPress={() => run(async () => {
          await workflows.bookDelivery(lead._id, dealId, date(when), notes);
          await refresh();
          setNotice('Delivery booked.');
        })} />
        {deliveries.map(row => <Text key={row._id} style={styles.text}>{new Date(row.when).toLocaleString()} · {row.status} · {row.accessories.filter(item => !item.completedAt).length} open accessories</Text>)}
      </View>}
      {panel === 'task' && <View style={styles.group}>
        <Text style={styles.text}>Assigned to {lead.owner_name || 'Unassigned'}</Text>
        <WorkflowField label="Task title" value={task} onChangeText={setTask} />
        <WorkflowField label="Task notes" value={notes} onChangeText={setNotes} />
        <WorkflowField label="Due time (ISO with timezone)" value={when} onChangeText={setWhen} />
        <WorkflowButton label="Assign follow-up task" disabled={busy || !lead.owner_id || !task || !when} onPress={() => run(async () => {
          await workflows.task(lead._id, { title: task, notes, dueAt: date(when) });
          setTask(''); setWhen(''); setNotes(''); setNotice('Task assigned.');
        })} />
      </View>}
      {busy && <Text style={styles.text}>Working…</Text>}
      {!!notice && <Text style={styles.text}>{notice}</Text>}
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    </>}
  </View>;
}
