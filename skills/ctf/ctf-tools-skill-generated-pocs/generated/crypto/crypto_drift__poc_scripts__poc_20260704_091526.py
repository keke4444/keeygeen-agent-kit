from sympy import Matrix, Poly, symbols, ZZ
from math import isqrt, gcd
N=70348019346920225151438034957813493231231443364520695925697367812678267378897050570635325016789186427527627744652884686026189881979099100944176495081442955265380095121863635075531798834758389879382247088008659295375722841294856190557973505558251155261597518040032088590658055177065503199735664745204227888427
a=5135405412325176436054976551920385005879895365610010802575907850325513518659484691656378726225610609209516825359660582079911861384474234368924884140945334509348765532424795469299266204346679735260094698493166169498311851100406909115273444255675286398694437571854269388837080201134630664629766706561917803344448
e=65537
c=9296542098018873044394759012765434299706576522096444493793810655415889697390132144995221239973859793936851932724715286107374874365336744786504435027863156982156088795593491345064398970849862482621588067098936463958310420017844272981803060478440169438214656457237359921285809149413605955223168775277392730747
k=73
S0=(k*(N+1)-a)//k
z0=isqrt(S0*S0-4*N)
p0=(S0+z0)//2
x=symbols('x')

def output(g):
    p=g; q=N//p; phi=(p-1)*(q-1); d=pow(e,-1,phi); m=pow(c,d,N)
    b=m.to_bytes((m.bit_length()+7)//8,'big')
    print('FLAGBYTES',b)

def try_basis(base,X,m):
    polys=[Poly((base+x)**i * N**(m-i), x, domain=ZZ) for i in range(m+1)]
    maxdeg=m
    rows=[]
    for p in polys:
        coeff=[0]*(maxdeg+1)
        for power,coef in p.terms():
            coeff[power[0]]=int(coef)*(X**power[0])
        rows.append(coeff)
    M=Matrix(rows)
    L=M.lll()
    for idx in range(L.rows):
        row=list(L.row(idx))
        coeff=[row[i]//(X**i) for i in range(maxdeg+1)]
        P=Poly(sum(coeff[i]*x**i for i in range(maxdeg+1)),x,domain=ZZ)
        if P.is_zero: continue
        # integer rational roots maybe
        for root,mult in P.ground_roots().items():
            r=int(root)
            if abs(r)<X*4:
                for cand in (base+r, base-r):
                    g=gcd(N,cand)
                    if g not in (1,N): output(g); return True
        try:
            roots=P.nroots(n=50,maxsteps=300)
        except Exception:
            continue
        for rr in roots:
            re,im=rr.as_real_imag()
            if abs(float(im))<1e-12:
                r=int(round(float(re)))
                if abs(r)<X*4:
                    for cand in (base+r, base-r):
                        g=gcd(N,cand)
                        if g not in (1,N): output(g); return True
    return False

print('base error expected <= about 2^?', 'p0bits', p0.bit_length())
for trunc in [120,130,140,150,155,160,170,180,200,220,240,260]:
    # use high bits only: base rounded down to multiple of X
    X=1<<trunc
    base=(p0//X)*X
    print('try trunc',trunc,'m',3, flush=True)
    for m in [2,3,4,5,6,8,10]:
        print(' m',m, flush=True)
        try:
            if try_basis(base,X,m): raise SystemExit
        except Exception as e:
            print(' err',type(e).__name__,str(e)[:80], flush=True)
print('not found')