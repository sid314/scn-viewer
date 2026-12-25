// @vitest-environment happy-dom
import {readFileSync,existsSync} from 'node:fs'
import {it,expect,vi} from 'vitest'
import {Vector3} from 'three'
import {invoke} from '@tauri-apps/api/core'
import {assemble} from '../src/model'

vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn(async()=>new Float32Array([0,0,0,0,1,0,0,0,1,0]).buffer)}))

const rovc='../rovc/rovc.scn'
it.skipIf(!existsSync(rovc))('assembles rovc and reuses unchanged meshes',async()=>{
 // Happy DOM rejects the single-quoted XML declaration accepted by WebKit and roxmltree.
 const xml=readFileSync(rovc,'utf8').replace(/^<\?xml.*?\?>\s*/,'')
 const source={xml,path:rovc,versions:{}}
 const model=await assemble(source)
 expect(model.warnings).toEqual([])
 expect(model.items.filter(i=>i.layer==='Sensors')).toHaveLength(6)
 const thrusters=model.items.filter(i=>i.layer==='Thrusters')
 expect(thrusters).toHaveLength(8)
 const first=thrusters.find(i=>i.name==='ThrusterHFP')!
 const axis=new Vector3(1,0,0).applyQuaternion(first.pose.quaternion)
 expect(axis.distanceTo(new Vector3(.5,.5,-Math.SQRT1_2))).toBeLessThan(.00001)
 expect(first.object.getWorldPosition(new Vector3()).distanceTo(new Vector3(.245,-.22,-.215))).toBeLessThan(.00001)
 const centers=model.items.filter(i=>i.layer==='Centers')
 expect(centers).toHaveLength(1)
 expect(centers[0].pose.position.z).toBeCloseTo(-.005172414,7)
 await assemble(source,model)
 expect(invoke).toHaveBeenCalledTimes(3)
 await assemble({...source,versions:{'data/propeller.obj':'modified'}},model)
 expect(invoke).toHaveBeenCalledTimes(4)
})

it('composes origin, compound and world transforms',async()=>{
 const xml=`<scenario><robot name="test"><world_transform xyz="1 2 3"/>
 <base_link type="compound"><external_part type="box" name="cube">
 <origin xyz="1 0 0"/><compound_transform xyz="2 0 0" rpy="0 0 ${Math.PI/2}"/>
 <dimensions xyz="1 1 1"/></external_part></base_link></robot></scenario>`
 const m=await assemble({xml,path:'test',versions:{}})
 const point=m.items[0].object.children[0].getWorldPosition(new Vector3())
 expect(point.distanceTo(new Vector3(3,-3,3))).toBeLessThan(1e-6)
})
