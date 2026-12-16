from pathlib import Path
from PIL import Image
import numpy as np

out = Path(__file__).resolve().parents[1]/'public'/'textures'/'realms'
out.mkdir(parents=True,exist_ok=True)
rng = np.random.default_rng(923)
w,h=2048,768
x,y=np.meshgrid(np.arange(w)/w,np.arange(h)/h)
def noise(cols,rows):
    grid=rng.normal(size=(rows,cols)).astype('f')
    img=Image.fromarray(np.tile(grid,(1,3))).resize((w*3,h),Image.Resampling.BICUBIC)
    return np.array(img)[:,w:w*2]
def save(name,im):
    Image.fromarray(im.clip(0,255).astype('uint8')).save(out/(name+'.jpg'),quality=94,subsampling=0)
def mix(a,b,t):
    weight=np.clip(t,0,1)[...,None]
    return np.array(a)*(1-weight)+np.array(b)*weight
def tint(color,t):return np.array(color)*t[...,None]
mist=sum(noise(10*2**i,4*2**i)*.57**i for i in range(8))
grain=noise(1200,600)
star=(rng.random((h,w))>.9985)*(1-y)
for key,top,edge,shine in [
    ('lava',[21,12,32],[219,61,20],[255,187,62]),
    ('blood',[9,5,30],[122,12,61],[255,70,94]),
    ('ice',[10,23,63],[70,150,210],[132,247,255]),
    ('sun',[24,60,137],[233,172,114],[255,241,179])]:
    cloud=mist*.26+noise(33,5)*.14+grain*.013
    sky=mix(top,edge,y**1.7+cloud*.27)
    lum=np.clip(cloud+y**3-.38,0,1)
    sky+=tint(shine,lum**2*.9)
    if key in ['blood','ice']:sky+=tint([230,234,255],star)
    if key=='ice':
        for i in range(3):
            band=.56+.09*np.sin(23*x+2*i)+.03*np.sin(43*x+i)+noise(32,2)*.025
            rays=np.clip(.43+noise(230,1)*.12+noise(15,2)*.25,0,1)
            sky+=tint([[29,239,166],[66,159,249],[161,68,204]][i],np.exp(-abs(y-band)*np.where(y>band,46,8))*rays)
    if key=='sun':
        sky+=tint(shine,np.maximum(0,np.sin(28*x+3*y+mist*.05))**6*y*.21)
    save(key,sky)
w=h=1024
x,y=np.meshgrid(np.arange(w)/w,np.arange(h)/h)
vein=sum(noise(6*2**i,6*2**i)*.53**i for i in range(8))
fine=noise(512,512)
marble=np.sin(30*x+13*y+vein*3.1)
crack=np.clip((marble-.91)*15,0,1)
save('marble',tint([198,206,222],.86+.1*vein+.035*fine-.28*crack))
save('fire',mix([77,8,5],[255,223,97],np.clip(.48+vein*.27+crack*.43+fine*.05,0,1)))
save('moon',tint([255,130,116],.83+vein*.16+fine*.05))
