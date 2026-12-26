"""Reads properties from uncooked Unreal 5.3 to 5.6 .uasset files. Only covers what extract.py needs."""
import struct,sys,json,os,glob
class R:
    def __init__(s,d,o=0): s.d=d;s.o=o
    def u(s,f):
        v=struct.unpack_from('<'+f,s.d,s.o); s.o+=struct.calcsize('<'+f); return v if len(v)>1 else v[0]
    def s(s_):
        n=s_.u('i')
        if n<0: b=s_.d[s_.o:s_.o-2*n]; s_.o-=2*n; return b.decode('utf-16le').rstrip('\0')
        b=s_.d[s_.o:s_.o+n]; s_.o+=n; return b.decode('latin1').rstrip('\0')
class Pkg:
    def __init__(p,path):
        d=p.d=open(path,'rb').read(); r=R(d); r.u('I'); leg=r.u('i'); r.u('i'); r.u('i'); v=p.v=r.u('i'); r.u('i')
        if v>=1016: r.o+=20; r.u('i')
        n=r.u('i'); r.o+=20*n
        if v<1016: r.u('i')
        r.s(); r.u('I'); nc,no=r.u('ii')
        if v>=1008: r.u('ii')
        r.s(); r.u('ii'); ec,eo,ic,io=r.u('iiii')
        if v>=1015: r.u('iiii')
        if v>=1014: r.u('i')
        dep=r.u('i')
        r=R(d,no); p.names=[]
        for _ in range(nc): p.names.append(r.s()); r.o+=4
        r=R(d,io); p.imp=[]
        for _ in range(ic):
            cp=p.fn(r);cn=p.fn(r);out=r.u('i');on=p.fn(r);r.o+=8
            if v>=1003:r.u('i')
            p.imp.append((cn,out,on))
        r=R(d,eo); p.exp=[]
        for _ in range(ec):
            c,su,te,ou=r.u('iiii');nm=p.fn(r);r.u('I');sz,of=r.u('qq');r.u('iii')
            if v<1005:r.o+=16
            if v>=1006:r.u('i')
            r.u('Iii')
            if v>=1003:r.u('i')
            r.u('iiiii')
            if v>=1010:r.u('qq')
            p.exp.append(dict(cls=c,sup=su,tmpl=te,outer=ou,name=nm,size=sz,off=of))
    def fn(p,r):
        i,n=r.u('ii'); return p.names[i]+(f'_{n-1}' if n else '')
    def ref(p,i,short=True):
        if i==0:return None
        if i>0:return p.exp[i-1]['name']
        c,o,n=p.imp[-i-1]; return n
    def props(p,i):
        e=p.exp[i]; r=R(p.d,e['off'])
        if p.v>=1011:
            if r.u('B')&2:r.u('B')
        try:return p.tags(r,e['off']+e['size'])
        except Exception as x:return {'!err':repr(x)}
    def tn(p,r):
        n=p.fn(r);k=r.u('i');return (n,[p.tn(r) for _ in range(k)])
    def tags(p,r,end):
        out={}
        while r.o<end:
            n=p.fn(r)
            if n=='None':break
            idx=0;bv=False
            if p.v>=1012:
                t=p.tn(r);sz=r.u('i');f=r.u('B')
                if f&1:idx=r.u('i')
                if f&2:r.o+=16
                if f&4:
                    if r.u('B')&2:r.u('B');r.u('I')
                bv=bool(f&16)
            else:
                ty=p.fn(r);sz,idx=r.u('ii');inn=[]
                if ty=='StructProperty':inn=[(p.fn(r),[])];r.o+=16
                elif ty=='BoolProperty':bv=bool(r.u('B'))
                elif ty in('ByteProperty','EnumProperty'):inn=[(p.fn(r),[])]
                elif ty in('ArrayProperty','SetProperty'):inn=[(p.fn(r),[])]
                elif ty=='MapProperty':inn=[(p.fn(r),[]),(p.fn(r),[])]
                if r.u('B'):r.o+=16
                if p.v>=1011:
                    if r.u('B')&2:r.u('B');r.u('I')
                t=(ty,inn)
            st=r.o
            try: val=bv if t[0]=='BoolProperty' else p.val(r,t,sz)
            except Exception as x: val='?'+repr(x)[:60]
            r.o=st+sz
            if idx or n in out and idx: out[f'{n}[{idx}]']=val
            else: out[n]=val
        return out
    def val(p,r,t,sz):
        k,inn=t;end=r.o+sz
        if k=='FloatProperty':return round(r.u('f'),5)
        if k=='DoubleProperty':return r.u('d')
        if k=='IntProperty':return r.u('i')
        if k in('NameProperty','EnumProperty'):return p.fn(r)
        if k=='ByteProperty':return r.u('B') if sz==1 else p.fn(r)
        if k in('ObjectProperty','ClassProperty'):return p.ref(r.u('i'))
        if k=='StrProperty':return r.s()
        if k=='StructProperty':
            s=inn[0][0] if inn else ''
            rd=lambda n:[round(x,5) for x in r.u('d'*n)]
            if s in('Vector','Rotator'):return rd(3)
            if s in('Quat','Vector4'):return rd(4)
            if s=='IntVector':return list(r.u('iii'))
            if s=='Vector2D':return rd(2)
            if s=='Box':a,b=rd(3),rd(3);return dict(min=a,max=b,valid=r.u('B'))
            if s in('Guid','LinearColor','Color','SoftObjectPath','Box3f','Vector3f'):return s
            return p.tags(r,end)
        if k=='ArrayProperty':
            n=r.u('i');it=inn[0]
            if it[0]=='StructProperty':
                if p.v<1012:
                    p.fn(r);p.fn(r);r.u('ii');sn=p.fn(r);r.o+=17
                    if p.v>=1011:r.u('B')
                    it=('StructProperty',[(sn,[])])
                return [p.val(r,it,end-r.o) for _ in range(n)]
            return [p.val(r,it,0 if it[0]!='ByteProperty' else 1) for _ in range(n)]
        return '~'+k
    def dump(p):
        o=[]
        for i,e in enumerate(p.exp):
            c=p.ref(e['cls'])
            if c in('EdGraph','Blueprint','SimpleConstructionScript') or (c or'').startswith('K2') : 
                if c!='Blueprint':continue
            o.append(dict(name=e['name'],cls=c,sup=p.ref(e['sup']),props=p.props(i)))
        return o
