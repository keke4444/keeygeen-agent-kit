from sympy import Matrix, Poly, symbols, ZZ
from math import isqrt, gcd
N=70348019346920225151438034957813493231231443364520695925697367812678267378897050570635325016789186427527627744652884686026189881979099100944176495081442955265380095121863635075531798834758389879382247088008659295375722841294856190557973505558251155261597518040032088590658055177065503199735664745204227888427
a=5135405412325176436054976551920385005879895365610010802575907850325513518659484691656378726225610609209516825359660582079911861384474234368924884140945334509348765532424795469299266204346679735260094698493166169498311851100406909115273444255675286398694437571854269388837080201134630664629766706561917803344448
e=65537
c=9296542098018873044394759012765434299706576522096444493793810655415889697390132144995221239973859793936851932724715286107374874365336744786504435027863156982156088795593491345064398970849862482621588067098936463958310420017844272981803060478440169438214656457237359921285809149413605955223168775277392730747
x=symbols('x')
k=73
S0=(k*(N+1)-a)//k
z0=isqrt(S0*S0-4*N)
for base0 in [(S0+z0)//2, (S0-z0)//2]:
    print('base bits',base0.bit_length())
    for Xbits in [140,145,150,155,160,170,180,200,220,240,255]:
        X=1<<Xbits
        for pbase in [base0, (base0//X)*X, ((base0+X//2)//X)*X]:
            for m in [2,3,4,5,6,8,10,12]:
                for t in [1,2,3,4,6,8]:
                    maxdeg=m+t
                    polys=[]
                    # g_i = N^(m-i)*(x+pbase)^i, i=0..m
                    for i in range(m+1):
                        polys.append(Poly((pbase+x)**i * (N**(m-i)), x, domain=ZZ))
                    # h_j = x^j*(x+pbase)^m, j=1..t
                    for j in range(1,t+1):
                        polys.append(Poly((x**j)*(pbase+x)**m, x, domain=ZZ))
                    rows=[]
                    for P in polys:
                        row=[0]*(maxdeg+1)
                        for (deg,),coef in P.terms():
                            row[deg]=int(coef)*(X**deg)
                        rows.append(row)
                    try:
                        L=Matrix(rows).lll()
                    except Exception:
                        continue
                    for idx in range(min(8,L.rows)):
                        row=list(L.row(idx))
                        coeff=[row[i]//(X**i) for i in range(maxdeg+1)]
                        P=Poly(sum(coeff[i]*x**i for i in range(maxdeg+1)), x, domain=ZZ)
                        if P.is_zero: continue
                        roots=[]
                        for r,mult in P.ground_roots().items():
                            roots.append(int(r))
                        if not roots:
                            try:
                                for rr in P.nroots(n=40,maxsteps=200):
                                    re,im=rr.as_real_imag()
                                    if abs(float(im))<1e-8:
                                        roots.append(int(round(float(re))))
                            except Exception:
                                pass
                        for r in set(roots):
                            if abs(r) <= X*4:
                                g=gcd(N,pbase+r)
                                if g not in (1,N):
                                    p=g; q=N//p
                                    phi=(p-1)*(q-1); d=pow(e,-1,phi); mm=pow(c,d,N)
                                    b=mm.to_bytes((mm.bit_length()+7)//8,'big')
                                    print('FOUND', 'Xbits',Xbits,'m',m,'t',t,'r',r)
                                    print(b)
                                    raise SystemExit
        print('done Xbits',Xbits, flush=True)
print('not found')