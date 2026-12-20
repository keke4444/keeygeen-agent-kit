from math import isqrt, gcd
from fpylll import IntegerMatrix, LLL
from sympy import Poly, symbols, ZZ

N=70348019346920225151438034957813493231231443364520695925697367812678267378897050570635325016789186427527627744652884686026189881979099100944176495081442955265380095121863635075531798834758389879382247088008659295375722841294856190557973505558251155261597518040032088590658055177065503199735664745204227888427
a=5135405412325176436054976551920385005879895365610010802575907850325513518659484691656378726225610609209516825359660582079911861384474234368924884140945334509348765532424795469299266204346679735260094698493166169498311851100406909115273444255675286398694437571854269388837080201134630664629766706561917803344448
e=65537
c=9296542098018873044394759012765434299706576522096444493793810655415889697390132144995221239973859793936851932724715286107374874365336744786504435027863156982156088795593491345064398970849862482621588067098936463958310420017844272981803060478440169438214656457237359921285809149413605955223168775277392730747
k=73
T=k*(N+1)-a
s0=T//k
D0=s0*s0-4*N
z0=isqrt(D0)
bases=[(s0+z0)//2, (s0-z0)//2]
x=symbols('x')

def decrypt(p):
    q=N//p
    phi=(p-1)*(q-1)
    d=pow(e,-1,phi)
    m=pow(c,d,N)
    b=m.to_bytes((m.bit_length()+7)//8,'big')
    print('FOUND')
    print('p=',p)
    print('q=',q)
    print('m=',b)
    return b

def try_linear(base, X, m):
    # basis: N^(m-i) * (base+x)^i, i=0..m; square lattice degree m+1
    polys=[]
    for i in range(m+1):
        polys.append(Poly((base+x)**i * (N**(m-i)), x, domain=ZZ))
    dim=m+1
    M=IntegerMatrix(dim, dim)
    for r,P in enumerate(polys):
        coeff=[0]*dim
        for deg,coef in P.terms():
            coeff[deg[0]]=int(coef)
        for j in range(dim):
            M[r,j]=coeff[j]*(X**j)
    LLL.reduction(M)
    for r in range(min(dim, 8)):
        coeff=[]
        ok=True
        for j in range(dim):
            val=int(M[r,j])
            den=X**j
            if val % den != 0:
                ok=False; break
            coeff.append(val//den)
        if not ok or all(v==0 for v in coeff):
            continue
        P=Poly(sum(coeff[j]*x**j for j in range(dim)), x, domain=ZZ)
        # exact integer roots first
        roots=[]
        try:
            for rr,mult in P.ground_roots().items():
                roots.append(int(rr))
        except Exception:
            pass
        if not roots:
            try:
                for rr in P.nroots(n=50, maxsteps=300):
                    re,im=rr.as_real_imag()
                    if abs(im) < 1e-30:
                        rv=int(round(float(re)))
                        roots.append(rv)
            except Exception:
                pass
        for rv in set(roots):
            if abs(rv) <= X*2:
                for cand in (base+rv, base-rv):
                    g=gcd(N, cand)
                    if 1<g<N:
                        return decrypt(g)
    return None

print('s0 bits',s0.bit_length(),'z0 bits',z0.bit_length())
for base_idx,base in enumerate(bases):
    print('base',base_idx,'bits',base.bit_length())
    for Xbits in [155,160,165,170,180,200,220]:
        X=1<<Xbits
        for m in [3,4,5,6,7,8,10,12]:
            print('try',base_idx,Xbits,m, flush=True)
            res=try_linear(base,X,m)
            if res:
                raise SystemExit
print('not found')
