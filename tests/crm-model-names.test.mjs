import test from 'node:test';
import assert from 'node:assert/strict';
import {workbookModel} from '../sales-site/basecost-workbook.mjs';
import {priceSigSales} from '../sales-site/profit-pricing.mjs';
const product = {group:'Neo & Micro',sku:'123',model:'Original',cost:200,prices:{C1:[30000]}};
const catalog = {version:'20261109',products:[product]};
const workbook = new Map([[product.group,{version:catalog.version,models:new Map([['123','Revised']])}]]);
test('apply only unambiguous same-version SKU names within a sheet',()=>{
  assert.equal(workbookModel(workbook,catalog,product),'Revised');
  assert.equal(workbookModel(workbook,{...catalog,version:'20261101'},product),'Original');
  assert.equal(workbookModel(workbook,catalog,{...product,group:'Resi'}),'Original');
  assert.equal(workbookModel(workbook,{...catalog,products:[product,{...product,model:'Other'}]},product),'Original');
});
test('old, revised and manually matched names retain CRM cost and commission',()=>{
  for (const model of ['Original','Revised','Alias']) {
    const row = [1,'RE','2026-11-25','','','',model,'Sigenergy','',1,'pcs',300,300];
    const result = priceSigSales({rows:[row]},'2026-11',catalog,{workbook,productMappings:new Map([['alias',product]])});
    assert.equal(result.base,20000);
    assert.equal(result.commission,120);
  }
  assert.equal(product.model,'Original');
});
