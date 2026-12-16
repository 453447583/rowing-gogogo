from pathlib import Path
import numpy as np
from PIL import Image

folder = Path(__file__).resolve().parents[1] / 'public' / 'textures' / 'storm'
folder.mkdir(exist_ok=True, parents=True)
rng = np.random.default_rng(301)
size = 1024
y, x = np.mgrid[:size, :size]
def noise(width, height):
    grid = rng.standard_normal((height,width)).astype('f')
    tile = np.tile(grid,(3,3))
    im = Image.fromarray(tile).resize((size*3,size*3),Image.Resampling.BICUBIC)
    return np.asarray(im)[size:2*size,size:2*size]
grain = noise(1024,1024)
patches = noise(8,8)*.34+noise(32,32)*.22+noise(96,96)*.16+grain*.07
streak = noise(175,6)
edge = np.minimum(abs(x%512-256),abs(y%256-128))
dx = np.minimum((x-256)%512,(256-x)%512)
dy = np.minimum((y-128)%256,(128-y)%256)
bolt = np.hypot(dx-24,dy-22)
rim = np.exp(-((edge-6)/2.8)**2)
joint = np.exp(-(edge/3.5)**2)
wear = np.clip(patches+np.exp(-edge/20)*.8+streak*.16+grain*.06-.34,0,1)
head = np.clip((9-bolt)/3,0,1)
groove = np.exp(-((bolt-10)/2)**2)
height = 1.7*rim-4*joint-1.7*groove+3.4*head+grain*.06+wear*.7
normal = np.stack([np.roll(height,1,1)-np.roll(height,-1,1),np.roll(height,-1,0)-np.roll(height,1,0),np.full_like(height,3)],axis=2)
normal /= np.linalg.norm(normal,axis=2,keepdims=True)
color = np.array([116,140,156]) + (9*grain+16*patches+streak*7+rim*57-joint*90-groove*72+head*68)[...,None]
color = color*(1-wear[...,None])+np.array([157,78,45])*wear[...,None]
rough = np.clip(105+wear*121+streak*17+grain*8+joint*60,50,250)
for name,data in [('plate',color),('normal',127.5*(1+normal)),('rough',rough)]:
    Image.fromarray(np.clip(data,0,255).astype('uint8')).save(folder/(name+'.jpg'),quality=91,subsampling=0)

cloud = sum(noise(12*2**i, 4*2**i)*.57**i for i in range(7))
detail = noise(72,16)*.16 + noise(240,72)*.08
v = y / size
sun = (.5+.5*np.cos((x/size-.54)*np.pi*2))**9
breaks = np.clip(.26-cloud*.32+detail,0,1)**2
sky = np.array([9,18,35]) + np.stack([v*23,v*40,v*53],axis=2)
sky += (breaks*(.38+.95*sun)*(.22+.9*v))[...,None]*np.array([97,158,200])
sky += (v**7)[...,None]*np.array([58,81,95])
Image.fromarray(np.clip(sky,0,255).astype('uint8')).resize((2048,768)).save(folder/'squall.jpg',quality=93)
