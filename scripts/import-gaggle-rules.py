"""Compile a supplied Gaggle workbook as inert data. Requires openpyxl."""
from pathlib import Path
import hashlib, json, re, sys
import openpyxl

source = Path(sys.argv[1])
book = openpyxl.load_workbook(source, read_only=True, data_only=True)
assert book.sheetnames == ['Provider','Location','Offering','Session','Categories','Subcategories','Additional Tags','Grade to Age Translation']
def rows(k, start):
    for n, row in enumerate(book.worksheets[k].values, 1):
        if n >= start and any(row):
            yield n, [str(v).strip() if v is not None else '' for v in row]+['']*11

def slug(s):
    return re.sub('[^a-z0-9]+','_',s.lower().replace('&',' and ')).strip('_')

fields = []
for k in range(4):
    for i,r in rows(k,2):
        fields.append(dict(sheet=book.sheetnames[k],row=i,note=not bool(r[1]),path=r[0] or 'themeDescription',type=r[1],
            allowed=r[2],description=r[3],required=r[4],importance=r[5],general=r[6],format=r[7],
            sportsClasses=r[8],parties=r[9],camps=r[10]))
cats=[]
for i,r in rows(4,4):
    activity=r[0].lower()
    key=slug(r[1])
    if activity=='camps': key='camp_'+key
    if activity=='photographers': key='photo_'+key
    if activity=='parties': key=key.removesuffix('s')
    if activity=='sports': key={'swimming_and_aquatics':'aquatics_swimming','outdoor_and_adventure':'outdoor_adventure'}.get(key,key.replace('_and_','_'))
    cats.append(dict(activity=activity,id=key,name=r[1],definition=r[2],rank=int(float(r[3])),row=i))
subs=[]
for i,r in rows(5,4):
    parent=next(c for c in cats if c['activity']==r[0].lower() and c['name']==r[1])
    subs.append(dict(activity=parent['activity'],category=parent['id'],name=r[2],definition=r[3],rank=int(float(r[4])) if r[4] else None,row=i))
tags=[dict(activity=r[0].lower(),name=r[1],definition=r[2],row=i) for i,r in rows(6,2)]
grades=[dict(grade=r[0],code=['','PS','PK','K',*map(str,range(1,13))][i-2],min=int(float(r[1])),max=int(float(r[2])),row=i) for i,r in rows(7,2)]
rentals=[x.removeprefix('PARTY_RENTALS_').replace('_',' ').title() for x in dict(rows(2,2))[9][2].split(', ') if x.startswith('PARTY_RENTALS_')]
assert [len(x) for x in [fields,cats,subs,tags,grades]]==[392,33,150,36,16]
data=dict(hash=hashlib.sha256(source.read_bytes()).hexdigest(),sheets=book.sheetnames,fields=fields,categories=cats,subcategories=subs,tags=tags,grades=grades,rentals=rentals,
    classification=[dict(rows(k,1))[1][0] for k in (4,5)])
Path('fixtures/domain/workbook-rules.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
