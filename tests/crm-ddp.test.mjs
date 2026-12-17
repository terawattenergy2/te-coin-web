import test from 'node:test';
import assert from 'node:assert/strict';
import {priceSigSales} from '../sales-site/profit-pricing.mjs';
import {calculateProfit} from '../sales-site/profit-calculation.mjs';
const product={model:'Unit',sku:'123',group:'Resi',cost:99,prices:{C1:[20000]},customerPrices:{}};
const catalog={version:'v',products:[product]};
const workbook=new Map([['Resi',{version:'v',products:new Map(),models:new Map([['123','Unit']]),ddp:new Map([['123',120.345]])}]]);
function row(qty=2, date='2026-11-14',seller='A',model='Unit') {
 return [1,'RE',date,seller,'','',model,'Sigenergy','',qty,'pcs',qty*200,qty*200];
}
const price=rows=>priceSigSales({rows},'2026-11',catalog,{includeDdp:true,workbook,from:'2026-11-12',to:'2026-11-15',sellerMatches:n=>n==='A'});
test('DDP uses sold units within cash filters and excludes deposits and excluded rows',()=>{
 const deposit=row(), excluded=row(); deposit[21]='เงินมัดจำ'; excluded[14]=true;
 const p=price([row(),row(5,'2026-11-11'),row(1,'2026-11-12','B'),row(1,'2026-12-10'),deposit,excluded,row(0)]);
 assert.equal(p.ddpCost,24069);
 assert.equal(p.base,24069);
 const r=calculateProfit({},[{...p,commission:100,expenses:[{cents:25}],cif:800,duty:1,excise:2,vat:3,operations:4}]);
 assert.equal(r.cashTotals.importCost,810);
 assert.equal(r.cashNet,p.sales-810-100-25);
});
test('unmatched items keep reference DDP separate from recorded import cost',()=>{
 const p=price([row(),row(1,'2026-11-14','A','Unknown')]);
 assert.equal(p.ddpCost,null);assert.equal(p.matchedDdp,24069);assert.equal(p.ddpMissing,1);
 assert.equal(calculateProfit({},[{...p,commission:100,expenses:[]}]).cashNet,null);
 assert.equal(price([]).ddpCost,0);
});
