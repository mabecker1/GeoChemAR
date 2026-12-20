"""Promolecular electron density isosurfaces at 0.024 e/Å³,
colored by an approximate molecular electrostatic potential.
Run with numpy and vtk; geometry is supplied in molecule_geometry.json.
"""
from pathlib import Path
import numpy as np
import json, base64
import vtk
from vtk.util.numpy_support import numpy_to_vtk, vtk_to_numpy

HERE = Path(__file__).resolve().parent
PARAMS={'H':[(1,3.78,0)],'C':[(2,21.5,0),(4,5.30,2)],'O':[(2,28.5,0),(6,7.40,2)]}
STEP=0.16
ISO=0.024
LIMIT=0.115
PALETTE=np.array([[.9,.05,.035],[1,.85,.10],[.13,.70,.24],[.13,.70,.24],[.04,.68,.94],[.045,.22,.85]])
b64=lambda a:base64.b64encode(a.tobytes()).decode()

def generate(m):
    pos=np.array([a[1] for a in m['atoms']])
    elements=[a[0] for a in m['atoms']]
    lo=pos.min(0)-3; hi=pos.max(0)+3
    shape=np.ceil((hi-lo)/STEP).astype(int)+1
    grid=np.ogrid[tuple(slice(0,int(n)) for n in shape)]
    rho=np.zeros(shape,np.float32)
    for e,p in zip(elements,pos):
        r=np.sqrt(sum((lo[i]+STEP*grid[i]-p[i])**2 for i in range(3)))
        for n,z,power in PARAMS[e]:
            rho+=n*z**(3+power)/(8*np.pi if power==0 else 96*np.pi)*r**power*np.exp(-z*r)
    assert max(rho[0].max(),rho[-1].max(),rho[:,0].max(),rho[:,-1].max(),rho[:,:,0].max(),rho[:,:,-1].max())<ISO
    image=vtk.vtkImageData()
    image.SetDimensions(*map(int,shape))
    image.SetOrigin(*map(float,lo))
    image.SetSpacing(STEP,STEP,STEP)
    image.GetPointData().SetScalars(numpy_to_vtk(rho.ravel(order='F'),deep=True))
    contour=vtk.vtkFlyingEdges3D()
    contour.SetInputData(image);contour.SetValue(0,ISO);contour.ComputeNormalsOff();contour.Update()
    clean=vtk.vtkCleanPolyData()
    clean.SetInputConnection(contour.GetOutputPort());clean.Update()
    geom=clean.GetOutput()
    verts=vtk_to_numpy(geom.GetPoints().GetData()).astype(np.float64)
    faces=vtk_to_numpy(geom.GetPolys().GetConnectivityArray()).reshape(-1,3).copy()
    a,b,c=verts[faces[:,0]],verts[faces[:,1]],verts[faces[:,2]]
    vol=np.einsum('ij,ij->i',a,np.cross(b,c)).sum()/6
    if vol<0: faces=faces[:,[0,2,1]];vol=-vol
    edges=np.sort(np.vstack([faces[:,[0,1]],faces[:,[1,2]],faces[:,[2,0]]]),axis=1)
    _,counts=np.unique(edges,axis=0,return_counts=True)
    assert np.all(counts==2), 'Open mesh'
    assert np.all(np.linalg.norm(np.cross(b-a,c-a),axis=1)>0)
    esp=np.zeros(len(verts))
    for q,p in zip(m['charges'],pos):
        esp+=q/np.maximum(np.linalg.norm(verts-p,axis=1),0.1)
    t=np.clip(esp/LIMIT,-1,1)
    rgb=np.array([np.interp(t,[-1,-.60,-.23,.23,.65,1],PALETTE[:,i]) for i in range(3)]).T
    valence=np.zeros(len(pos),int)
    lengths=[]
    for a,b,o in m['bonds']:
        valence[a]+=o;valence[b]+=o
        lengths.append(float(np.linalg.norm(pos[a]-pos[b])))
    assert np.array_equal(valence,[{'C':4,'H':1,'O':2}[e] for e in elements])
    assert abs(sum(m['charges']))<1e-8
    assert min(lengths)>.85 and max(lengths)<1.70
    data={'positionsB64':b64(verts.astype('<f4')),'indicesB64':b64(faces.astype('<u4')),'colorsB64':b64(np.round(rgb*255).astype('u1'))}
    info={'formula':m['formula'],'atom_count':len(pos),'bond_count':len(lengths),'net_charge':sum(m['charges']),'vertex_count':len(verts),'triangle_count':len(faces),'closed_manifold':True,'bounds_A':np.ptp(verts,axis=0).round(3).tolist(),'volume_A3':round(vol,2),'bond_lengths_A':[round(min(lengths),5),round(max(lengths),5)],'esp_range':[round(float(esp.min()),5),round(float(esp.max()),5)]}
    return data,info

if __name__=='__main__':
    molecules=json.loads((HERE/'molecule_geometry.json').read_text())
    out={};report={}
    for key,m in molecules.items():
        out[key],report[key]=generate(m)
        print(key,report[key])
    (HERE/'surfaceData.json').write_text(json.dumps(out,separators=(',',':')))
    (HERE/'calculation_metadata.json').write_text(json.dumps(report,indent=2))
