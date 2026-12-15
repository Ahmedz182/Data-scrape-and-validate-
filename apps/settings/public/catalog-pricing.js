// Display-only summaries: stored offering prices and session values stay intact.
export function lowestSessionPrices(offering, records) {
  const groups = new Map();
  let unpriced = 0;
  for (const session of records) {
    if (session.kind !== 'session' || session.offeringId !== offering.id || session.providerId !== offering.providerId || session.discarded || session.effectiveDiscarded || session.expired) continue;
    // Pricing inherits as a whole object, matching the catalog's effective values.
    const pricing = session.fields.pricing ?? offering.fields.pricing;
    if (!pricing || typeof pricing.baseCost !== 'number' || !Number.isFinite(pricing.baseCost) || pricing.baseCost < 0) { unpriced++; continue; }
    const currency = typeof pricing.currency === 'string' ? pricing.currency.toUpperCase() : 'USD';
    const unit = typeof pricing.unit === 'string' ? pricing.unit : '';
    const key = JSON.stringify([currency, unit]);
    const previous = groups.get(key);
    if (!previous || pricing.baseCost < previous.pricing.baseCost) groups.set(key, { pricing: {...pricing, currency}, sessionId: session.id, sessionName: session.fields.name, inherited: session.fields.pricing == null });
  }
  return { prices: [...groups.values()].sort((a,b)=>JSON.stringify([a.pricing.currency,a.pricing.unit]).localeCompare(JSON.stringify([b.pricing.currency,b.pricing.unit]))), unpriced };
}
