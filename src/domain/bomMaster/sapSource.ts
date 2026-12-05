/* What "Fetch from SAP" returns in the demo. Amber's real SAP rows are client data and never committed (the repo is
   public): when src/domain/bomMaster/sap.local.json is on this machine it is used in development; otherwise (a fresh
   clone, CI, any production build) a made-up sample in SAP's exact format, with the same kinds of problems (blank and inconsistent
   fields) for Costing to clean. */
import type { SapBomRow } from './index';

// Development and tests only: a production build never contains Amber's rows, even when the file is on the machine
// that builds it (the branch is dropped at build time, and the JSON with it).
const found = import.meta.env.PROD ? {} : import.meta.glob<SapBomRow[]>('./sap.local.json', { eager: true, import: 'default' });
const real = Object.values(found)[0];

/** Made-up rows in SAP's layout: a finished good, then its indoor and outdoor units. Brands and codes are fictional. */
export const SAMPLE_SAP_BOM: SapBomRow[] = [
  { item: 'FG10K3S26DEMO', product: 'Split Air Conditioner', spec: '1.0T 3S INV Demo Breeze' },
  { item: 'FG10K3S26DEMO-I', product: 'Indoor Unit', spec: '1.0T 3S INV Demo Breeze' },
  { item: 'FG10K3S26DEMO-O', product: 'Outdoor Unit', spec: '1.0T 3S INV Demo Breeze' },
  { item: 'IDU15K5S26NV01', product: 'Indoor Unit', spec: 'NVX-15CSD/EV5AM' },
  { item: 'ODU15K5S26NV01', product: 'Outdoor Unit', spec: 'NVX-15CSD/EV5AM' },
  { item: 'IDU18K3S26NV02', product: 'Indoor Unit', spec: 'NVX-18CSD/EV3AR' },
  { item: 'ODU18K3S26NV02', product: 'Outdoor Unit', spec: 'NVX-18CSD/EV3AR' },
  { item: 'FG15K3S26SKY', product: 'SPLIT AIR CONDITIONER', spec: 'Skyline Cool_1.5 Ton_15K3S' },
  { item: 'ODU15K3S26SKY', product: 'OUTDOOR UNIT', spec: 'SKYLINE 15K3S26' },
  { item: 'IDU15K3S26SKY', product: 'INDOOR UNIT', spec: 'SKYLINE 15K3S26' },
  { item: 'FG12K4S26ORB', product: 'Split Air Conditioner', spec: 'Orbit ORB12K4S26' },
  { item: 'FG12K4S26ORB-IDU', product: 'Indoor Unit', spec: 'Orbit' },
  { item: 'FG12K4S26ORB-ODU', product: 'Outdoor Unit', spec: '' },
  { item: 'IDU20K3S26HX', product: 'Indoor Unit', spec: 'Indoor Unit AC 2.0T TR HX 24J' },
  { item: 'ODU20K3S26HX', product: 'Outdoor Unit', spec: 'Outdoor Unit AC 2.0T TR HX 24' },
  { item: 'IDU12K5S26NV03', product: '', spec: 'NVX-12CSD/EV5AM' },
  { item: 'ODU12K5S26NV03', product: 'Outdoor Unit', spec: 'NVX-12CSD/EV5AM' },
];

/** True when the demo is running on the made-up sample (Amber's file is not on this machine). */
export const SAP_BOM_IS_SAMPLE = !Array.isArray(real) || real.length === 0;
/** The rows SAP returns on a fetch. */
export const sapBomRows = (): SapBomRow[] => (SAP_BOM_IS_SAMPLE ? SAMPLE_SAP_BOM : real).map((r) => ({ ...r }));
