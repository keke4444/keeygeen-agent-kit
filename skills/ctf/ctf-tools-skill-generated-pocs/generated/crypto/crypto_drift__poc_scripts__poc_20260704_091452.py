from sympy import Matrix, Poly, symbols, ZZ, resultant
from math import isqrt, gcd

N=70348019346920225151438034957813493231231443364520695925697367812678267378897050570635325016789186427527627744652884686026189881979099100944176495081442955265380095121863635075531798834758389879382247088008659295375722841294856190557973505558251155261597518040032088590658055177065503199735664745204227888427
a=5135405412325176436054976551920385005879895365610010802575907850325513518659484691656378726225610609209516825359660582079911861384474234368924884140945334509348765532424795469299266204346679735260094698493166169498311851100406909115273444255675286398694437571854269388837080201134630664629766706561917803344448
e=65537
c=9296542098018873044394759012765434299706576522096444493793810655415889697390132144995221239973859793936852724715286107374874365336744786504435027863156982156088795593491345064398970849862482621588067098936463958310420017844272981803060478440169438214656457237359921285809149413605955223168775277392730747
# correct c from output (previous line typo guard)
c=9296542098018873044394759012765434299706576522096444493793810655415889697390132144995221239973859793936851932724715286107374874365336744786504435027863156982156088795593491345064398970849862482621588067098936463958310420017844272981803060478440169438214656457237359921285809149413605955223168775277392730747

k=73
S0=(k*(N+1)-a)//k
z0=isqrt(S0*S0-4*N)
p0=(S0+z0)//2
x=symbols('x')

def factor_from_p(p):
    if p>1 and N%p==0:
        q=N//p
        phi=(p-1)*(q-1)
        d=pow(e,-1,phi)
        m=pow(c,d,N)
        b=m.to_bytes((m.bit_length()+7)//8,'big')
        print('FOUND p',p)
        print('m bytes',b)
        return True
    return False

def try_coppersmith(pbase, X, m=4, t=4):
    # f(x)=pbase+x, root modulo unknown factor p >= N^0.5
    polys=[]
    # Howgrave-Graham basis for degree 1
    for i in range(m+1):
        for j in range(t):
            expr=(x**j)*(pbase+x)**i*(N**(m-i))
            polys.append(Poly(expr, x, domain=ZZ))
    maxdeg=max(p.degree() for p in polys)
    rows=[]
    for p in polys:
        coeff=[0]*(maxdeg+1)
        for deg,coef in enumerate(reversed(p.all_coeffs())):
            coeff[deg]=int(coef)*(X**deg)
        rows.append(coeff)
    M=Matrix(rows)
    L=M.lll()
    candidates=[]
    for idx in range(min(10, L.rows)):
        row=list(L.row(idx))
        coeff=[row[deg]//(X**deg) for deg in range(maxdeg+1)]
        # create polynomial low->high to high->low
        P=Poly(sum(coeff[i]*x**i for i in range(maxdeg+1)), x, domain=ZZ)
        if P.is_zero: continue
        try:
            roots=P.nroots(n=30, maxsteps=200)
        except Exception:
            continue
        for r in roots:
            if abs(getattr(r,'as_real_imag',lambda: (r,0))()[1]) < 1e-20:
                rv=int(round(float(r.as_real_imag()[0])))
                if abs(rv) < X*2:
                    candidates.append(rv)
    for rv in sorted(set(candidates)):
        for cand in (pbase+rv, pbase-rv):
            g=gcd(N,cand)
            if g not in (1,N):
                return factor_from_p(g)
    return False

print('p0 bits',p0.bit_length())
for shift in [0,1,-1,2,-2,4,-4,8,-8]:
    base=p0+shift
    for xb in [150,155,160,170,180,200,220,240]:
        print('try shift',shift,'Xbits',xb, flush=True)
        if try_coppersmith(base, 1<<xb, m=3, t=4):
            raise SystemExit
print('not found')
