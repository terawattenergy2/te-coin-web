export const priceTierLabels = {
  Resi: {
    title: 'Resi SigenStor',
    C1: 'Gold & Silver Dealer (TIER 2)',
    C2: 'Certified Dealer',
    B1: 'New Dealer, KA, Installer',
    A1: 'Installer Accum 5M & Bottom Line EPC',
    A2: 'End User, Retail',
  },
  'Neo & Micro': {
    title: 'Sigen NEO & SigenMicro',
    C1: 'Gold & Tier 2',
    C2: 'Certified Dealer',
    B1: 'KA & New Dealer',
    A1: 'Installer Price, Bottom Line EPC',
    A2: 'End User, Retail',
  },
  'C&I Utility': {
    title: 'C&I & Utility',
    C1: 'Tier 2 KPI >15M',
    C2: 'Installer Single Delivery >5M',
    B1: 'Installer Single Delivery <5M (Bottom Line Price)',
    A1: 'Recommended End User Purchase Price',
    A2: 'Recommended Market Price (Public On-web)',
  },
};


export const separateCustomerGroups = {
  Resi: {
    C1: ['Gold (TIER 2)', 'Silver Dealer (TIER 2)'],
    B1: ['New Dealer', 'KA', 'Installer'],
    A1: ['Installer Accum 5M', 'Bottom Line EPC'],
    A2: ['End User', 'Retail'],
  },
  'Neo & Micro': {
    C1: ['Gold', 'Tier 2'],
    B1: ['KA', 'New Dealer'],
    A1: ['Installer Price', 'Bottom Line EPC'],
    A2: ['End User', 'Retail'],
  },
};
