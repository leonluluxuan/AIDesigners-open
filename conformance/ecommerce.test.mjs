import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {checkDesignInput,AIDesignerClient} from "../packages/api-client/dist/index.js";
const project=JSON.parse(await readFile(new URL("../examples/ecommerce-external.json",import.meta.url)));
const caps={ecommerce:{planning:{version:1}}};
test("external designs require compatible hosts and complete module plans",()=>{
 assert.throws(()=>checkDesignInput(project,{}));
 assert.throws(()=>checkDesignInput({...project,workflow:"a_plus"},caps));
 assert.throws(()=>checkDesignInput({...project,planningMode:"ai"},caps));
 assert.throws(()=>checkDesignInput({...project,designPlan:{creatives:[]}},caps));
 checkDesignInput(project,caps);
});
test("external submission never requests a hosted plan",async()=>{
 const calls=[];
 const api=new AIDesignerClient({baseUrl:"https://example.com",apiKey:"aid_test_conformance",fetch:async(url,init)=>{
 calls.push(new URL(url).pathname);
 if(init.method==="POST")assert.deepEqual(JSON.parse(init.body),project);
 return Response.json(caps);
 }});
 await api.createEcommerceProject(project);
 assert.equal(calls.length,2);
 assert.ok(calls[0].endsWith("/capabilities")&&calls[1].endsWith("/ecommerce/projects"));
});
