// Writes src/catalog/data/facts.json: what parts hold, lift and burn, from the data file the game ships.
//   node tools/catalog/facts.mjs <Docs/en-US.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { className, readDocs } from './docs.mjs';

const docs = readDocs(process.argv[2]);
const data = new URL('../../src/catalog/data/', import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, data), 'utf8'));
const itemPaths = new Map(read('items.json').map(({ path }) => [className(path), path]));
const missing = new Set();
const itemPath = (name) => itemPaths.get(name) ?? (missing.add(name), undefined);

const num = (value) => (value ? Number(value) : undefined);
const positive = (value) => (value > 0 ? value : undefined);
const round = (value) => Number(value.toFixed(4));

/** How many a minute at 100% clock speed. Energy is in MJ for each item, or for each litre of a fluid. */
function fuels(doc) {
  const megawatts = num(doc.mPowerProduction);
  if (!Array.isArray(doc.mFuel) || !megawatts) return undefined;
  const water = doc.mRequiresSupplementalResource === 'True' ? round((megawatts * num(doc.mSupplementalToPowerRatio) * 60) / 1000) : undefined;
  return doc.mFuel.flatMap(({ mFuelClass, mByproduct, mByproductAmount }) => {
    const item = itemPath(mFuelClass);
    const { mEnergyValue, mForm } = docs.get(mFuelClass);
    const energy = num(mEnergyValue) * (mForm === 'RF_SOLID' ? 1 : 1000);
    if (!item || !energy) return [];
    const perMinute = round((megawatts * 60) / energy);
    const waste = mByproduct && { item: itemPath(mByproduct), perMinute: round(perMinute * num(mByproductAmount)) };
    return [{ item, perMinute, ...(water && { water }), ...(waste && { waste }) }];
  });
}

const lines = read('parts.json').flatMap(({ typePath }) => {
  const doc = docs.get(className(typePath));
  if (!doc) return [];
  const isLiquid = typePath.includes('TrainDockingStationLiquid');
  const isPump = doc.native === 'FGBuildablePipelinePump';
  const facts = {
    // A freight platform's slots, and those of a drone port, have names of their own.
    slots: isLiquid ? undefined : positive(num(doc.mInventorySizeX ?? doc.mStorageSizeX) * num(doc.mInventorySizeY ?? doc.mStorageSizeY)),
    /** Cubic metres. */
    capacity: num(doc.mStorageCapacity),
    /** Metres. */
    headLift: isPump ? positive(num(doc.mDesignPressure)) : undefined,
    /** What a pump still reaches beyond the lift that it is made for. */
    mostHeadLift: isPump ? positive(num(doc.mMaxPressure)) : undefined,
    /** MWh, and MW. */
    stores: num(doc.mPowerStoreCapacity),
    charge: num(doc.mPowerInputCapacity),
    /** MW, and the share of the grid's power that comes on top. */
    makes: num(doc.mBasePowerProduction),
    boost: num(doc.mBaseBoostPercentage),
    fuels: fuels(doc),
  };
  const known = Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined && !Number.isNaN(value)));
  return Object.keys(known).length ? [`${JSON.stringify(typePath)}: ${JSON.stringify(known)}`] : [];
});
writeFileSync(new URL('facts.json', data), `{\n${lines.join(',\n')}\n}\n`);
console.log(`facts.json: ${lines.length} parts`, missing.size ? `, without a path: ${[...missing].join(' ')}` : '');
