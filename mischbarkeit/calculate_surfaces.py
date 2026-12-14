import numpy as np,json,base64
from rdkit import Chem
from rdkit.Chem import AllChem,rdMolDescriptors
from skimage.measure import marching_cubes
out='/mnt/data/GeoChemAR_mischbarkeit_1a'
chain='C(=O)CCCCCCC/C=C\\CCCCCCCC'
smiles={'WATER':'O','ETHANOL':'CCO','GLYCEROL':'OCC(O)CO','HEXANE':'CCCCCC','CYCLOHEXANE':'C1CCCCC1','OIL':'C(O'+chain+')C(O'+chain+')CO'+chain}
names=['Wasser','Ethanol','Glycerin','Hexan','Cyclohexan','Öl (Triolein)']; formulas=['H2O','C2H6O','C3H8O3','C6H14','C6H12','C57H104O6']
params={'H':[(1,3.78,0)],'C':[(2,21.5,0),(4,5.30,2)],'O':[(2,28.5,0),(6,7.40,2)]}
iso=.024; limit=.115
b64=lambda a:base64.b64encode(a.tobytes()).decode()
data={};surfaces={};report={}
for (key,s),name,expected in zip(smiles.items(),names,formulas):
 m=Chem.AddHs(Chem.MolFromSmiles(s));formula=rdMolDescriptors.CalcMolFormula(m);assert formula==expected,(key,formula)
 p=AllChem.ETKDGv3();p.randomSeed=20261214;p.numThreads=2;p.maxIterations=1500
 if key=='OIL':
  m0=Chem.RemoveHs(m);p.useRandomCoords=True;p.maxIterations=100
  ids=list(AllChem.EmbedMultipleConfs(m0,numConfs=2,params=p));assert ids,key
  m=Chem.AddHs(m0,addCoords=True)
 else: ids=list(AllChem.EmbedMultipleConfs(m,numConfs=6,params=p));assert ids,key
 opts=AllChem.MMFFOptimizeMoleculeConfs(m,numThreads=2,maxIters=1800,mmffVariant='MMFF94');k=min(range(len(opts)),key=lambda i:(opts[i][0]!=0,opts[i][1]));pos=m.GetConformer(ids[k]).GetPositions();elements=[a.GetSymbol() for a in m.GetAtoms()];heavy=np.array([i for i,e in enumerate(elements) if e!='H']);pos-=pos[heavy].mean(0)
 if len(heavy)>1:
  _,_,V=np.linalg.svd(pos[heavy],full_matrices=True);V[-1]*=np.linalg.det(V);pos=pos@V.T
  if key=='ETHANOL' and pos[heavy[-1],0]<pos[heavy[0],0]:pos[:,[0,2]]*=-1
 else:
  v1=pos[1]/np.linalg.norm(pos[1]);v2=pos[2]/np.linalg.norm(pos[2]);x=v1-v2;x/=np.linalg.norm(x);y=v1+v2;y/=np.linalg.norm(y);z=np.cross(x,y);pos=pos@np.array([x,y,z]).T
 if key=='WATER':
  a=np.deg2rad(104.5/2);pos=np.array([[0,0,0],[.958*np.sin(a),.958*np.cos(a),0],[-.958*np.sin(a),.958*np.cos(a),0]])
 pos-=(pos.max(0)+pos.min(0))/2
 props=AllChem.MMFFGetMoleculeProperties(m);charges=np.array([props.GetMMFFPartialCharge(i) for i in range(len(elements))]);
 if key in ('HEXANE','CYCLOHEXANE'):charges[:]=0
 if key=='OIL':
  oxy=[a.GetIdx() for a in m.GetAtoms() if a.GetSymbol()=='O'];dm=Chem.GetDistanceMatrix(m);remote=[i for i in range(len(elements)) if min(dm[i,j] for j in oxy)>3];charges[remote]=0;charges[remote]-=charges.sum()/len(remote)
 assert abs(charges.sum())<1e-8
 step=.18 if key!='OIL' else .23;lo=pos.min(0)-3;hi=pos.max(0)+3;shape=np.ceil((hi-lo)/step).astype(int)+1;axes=[lo[i]+np.arange(shape[i])*step for i in range(3)];rho=np.zeros(shape,np.float32)
 for e,p0 in zip(elements,pos):
  sl=[slice(max(0,int(np.floor((p0[i]-4-lo[i])/step))),min(shape[i],int(np.ceil((p0[i]+4-lo[i])/step))+1)) for i in range(3)]
  rr=np.sqrt(sum((axes[i][sl[i]].reshape(tuple(-1 if j==i else 1 for j in range(3)))-p0[i])**2 for i in range(3)))
  for n,z,power in params[e]:rho[tuple(sl)]+=n*z**(3+power)/(8*np.pi if power==0 else 96*np.pi)*rr**power*np.exp(-z*rr)
 assert max(rho[0].max(),rho[-1].max(),rho[:,0].max(),rho[:,-1].max(),rho[:,:,0].max(),rho[:,:,-1].max())<iso
 verts,faces,norms,_=marching_cubes(rho,iso,spacing=(step,)*3,allow_degenerate=False);verts+=lo
 a,b,c=verts[faces[:,0]],verts[faces[:,1]],verts[faces[:,2]]
 if np.einsum('ij,ij->i',a,np.cross(b,c)).sum()<0:faces=faces[:,[0,2,1]]
 edges=np.sort(np.vstack([faces[:,[0,1]],faces[:,[1,2]],faces[:,[2,0]]]),axis=1);_,cts=np.unique(edges,axis=0,return_counts=True);assert np.all(cts==2),key
 esp=np.zeros(len(verts));
 for q,p0 in zip(charges,pos):esp+=q/np.maximum(np.linalg.norm(verts-p0,axis=1),.1)
 t=np.clip(esp/limit,-1,1);stops=np.array([[.9,.05,.035],[1,.85,.10],[.20,.78,.28],[.09,.78,.96],[.08,.25,.95]])
 colors=np.array([np.interp(t,[-1,-.5,0,.5,1],stops[:,i]) for i in range(3)]).T
 bonds=[[b.GetBeginAtomIdx(),b.GetEndAtomIdx(),int(b.GetBondTypeAsDouble())] for b in m.GetBonds()];lengths=[float(np.linalg.norm(pos[i]-pos[j])) for i,j,o in bonds];assert min(lengths)>.85 and max(lengths)<1.70
 if key=='OIL':assert sum(o==2 and elements[i]==elements[j]=='C' for i,j,o in bonds)==3 and sum(o==2 and {elements[i],elements[j]}=={'C','O'} for i,j,o in bonds)==3
 data[key]={'name':name,'formula':formula,'atoms':[[e,p0.round(6).tolist()] for e,p0 in zip(elements,pos)],'bonds':bonds,'charges':charges.round(8).tolist()}
 surfaces[key]={'positionsB64':b64(verts.astype('<f4')),'indicesB64':b64(faces.astype('<u4')),'colorsB64':b64(np.round(colors*255).astype('u1'))}
 report[key]={'formula':formula,'atoms':len(elements),'bonds':len(bonds),'double_bonds':sum(o==2 for i,j,o in bonds),'net_charge':float(charges.sum()),'vertices':len(verts),'triangles':len(faces),'edge_manifold':True,'bounds_A':np.ptp(verts,axis=0).round(3).tolist(),'esp_range':[float(esp.min()),float(esp.max())],'MMFF_converged':opts[k][0]==0,'bond_lengths_A':[min(lengths),max(lengths)]};print(key,report[key],flush=True)
open(out+'/moleculeData.js','w').write('export const MOLECULES='+json.dumps(data,separators=(',',':'),ensure_ascii=False)+';\n');open(out+'/surfaceData.js','w').write('export const SURFACES='+json.dumps(surfaces,separators=(',',':'))+';\n');open(out+'/calculation_metadata.json','w').write(json.dumps(report,indent=2,ensure_ascii=False))
