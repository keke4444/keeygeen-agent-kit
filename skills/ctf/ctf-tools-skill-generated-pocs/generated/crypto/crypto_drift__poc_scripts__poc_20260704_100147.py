from math import isqrt
from fpylll import IntegerMatrix, LLL, CVP

N=70348019346920225151438034957813493231231443364520695925697367812678267378897050570635325016789186427527627744652884686026189881979099100944176495081442955265380095121863635075531798834758389879382247088008659295375722841294856190557973505558251155261597518040032088590658055177065503199735664745204227888427
a=5135405412325176436054976551920385005879895365610010802575907850325513518659484691656378726225610609209516825359660582079911861384474234368924884140945334509348765532424795469299266204346679735260094698493166169498311851100406909115273444255675286398694437571854269388837080201134630664629766706561917803344448
e=65537
c=9296542098018873044394759012765434299706576522096444493793810655415889697390132144995221239973859793936851932724715286107374874365336744786504435027863156982156088795593491345064398970849862482621588067098936463958310420017844272981803060478440169438214656457237359921285809149413605955223168775277392730747
k=73
T=k*(N+1)-a
s0=T//k
rem=T%k
D0=s0*s0-4*N
z0=isqrt(D0)
r=D0-z0*z0
U=( (1<<150) + rem + k-1)//k
V=(s0*U)//z0 + 1000
print('rem',rem,'Ubits',U.bit_length(),'Vbits',V.bit_length(),'r bits',r.bit_length())

def check(u,v):
    if u<0 or u>U*2: return False
    S=s0+u
    D=S*S-4*N
    z=isqrt(D)
    if z*z==D:
        p=(S+z)//2; q=(S-z)//2
        if p*q==N:
            phi=(p-1)*(q-1)
            d=pow(e,-1,phi)
            m=pow(c,d,N)
            b=m.to_bytes((m.bit_length()+7)//8,'big')
            print('FOUND u,v',u,v)
            print(b)
            return True
    return False

# direct CVP with scaled coordinates
for Rbits in range(290, 331, 5):
    R=1<<Rbits
    Cu=max(1,R//U)
    Cv=max(1,R//V)
    # M controls first-coordinate wrap; near product coefficient scale
    for Mbits in [Rbits+10, 520, 540, 560, 580, 600, 640, 680]:
        M=1<<Mbits
        B=IntegerMatrix(3,3)
        B[0,0]=M; B[0,1]=0; B[0,2]=0
        B[1,0]=2*s0; B[1,1]=Cu; B[1,2]=0
        B[2,0]=-2*z0; B[2,1]=0; B[2,2]=Cv
        LLL.reduction(B)
        try:
            vec=CVP.closest_vector(B, (-r,0,0))
        except Exception as ex:
            continue
        if vec[1] % Cu or vec[2] % Cv:
            continue
        u=vec[1]//Cu
        v=vec[2]//Cv
        # signs may flip depending reduced basis combination? coordinate signs direct in lattice vector
        for uu,vv in [(u,v),(-u,v),(u,-v),(-u,-v)]:
            lin=2*s0*uu-2*z0*vv+r
            if abs(lin).bit_length()<310:
                print('cand Rbits',Rbits,'Mbits',Mbits,'u bits',abs(uu).bit_length(),'v bits',abs(vv).bit_length(),'linbits',abs(lin).bit_length())
            if check(uu,vv):
                raise SystemExit
print('no cvp')
