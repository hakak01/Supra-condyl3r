"""Tiny software point-splat renderer for preview PNGs (no OpenGL needed)."""
import numpy as np, trimesh
def splat(meshes, colors, view, up, px=0.2, npts=1500000, bounds=None):
    """Orthographic point-splat render. view: direction camera looks along. returns RGB image."""
    view = np.asarray(view,float); view/=np.linalg.norm(view)
    up = np.asarray(up,float); up -= view*up.dot(view); up/=np.linalg.norm(up)
    right = np.cross(view, up)
    P=[];N=[];C=[]
    tot = sum(m.area for m in meshes)
    for m,c in zip(meshes,colors):
        n = max(2000,int(npts*m.area/tot))
        pts, fi = trimesh.sample.sample_surface(m, n, seed=1)
        P.append(pts); N.append(m.face_normals[fi]); C.append(np.tile(c,(n,1)))
    P=np.vstack(P);N=np.vstack(N);C=np.vstack(C)
    u = P@right; v = P@up; d = P@view
    if bounds is None: bounds=(u.min(),u.max(),v.min(),v.max())
    u0,u1,v0,v1=bounds
    W=int((u1-u0)/px)+1; H=int((v1-v0)/px)+1
    iu=((u-u0)/px).astype(int); iv=(H-1-((v-v0)/px)).astype(int)
    ok=(iu>=0)&(iu<W)&(iv>=0)&(iv<H)
    iu,iv,d,N,C=iu[ok],iv[ok],d[ok],N[ok],C[ok]
    order=np.argsort(-d)  # far first, near overwrite
    img=np.ones((H,W,3)); 
    shade=np.abs(N@(-view))*0.75+0.25
    img[iv[order],iu[order]]=C[order]*shade[order,None]
    return img

def splat_fc(m, fc, view, up, px=0.2, npts=1500000, bounds=None):
    view=np.asarray(view,float); view/=np.linalg.norm(view)
    up=np.asarray(up,float); up-=view*up.dot(view); up/=np.linalg.norm(up); right=np.cross(view,up)
    P,fi=trimesh.sample.sample_surface(m,npts,seed=1); N=m.face_normals[fi]; C=fc[fi]
    u=P@right; v=P@up; d=P@view
    if bounds is None: bounds=(u.min(),u.max(),v.min(),v.max())
    u0,u1,v0,v1=bounds; W=int((u1-u0)/px)+1; H=int((v1-v0)/px)+1
    iu=((u-u0)/px).astype(int); iv=(H-1-((v-v0)/px)).astype(int)
    ok=(iu>=0)&(iu<W)&(iv>=0)&(iv<H); iu,iv,d,N,C=iu[ok],iv[ok],d[ok],N[ok],C[ok]
    o=np.argsort(-d); img=np.ones((H,W,3)); sh=np.abs(N@(-view))*0.75+0.25
    img[iv[o],iu[o]]=C[o]*sh[o,None]; return img
