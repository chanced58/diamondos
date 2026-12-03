/**
 * Synthetic files in the exact layout of a Home Team Online league export
 * (headers, "Last, First" names, blank jersey numbers, "(Coach)" notes, an
 * asterisked team, baseball-notation innings, a blank INN). Names are made up.
 */
export const HTO_BATTING_CSV = [
  'No,Name,Team,G,PA,AB,R,H,2B,3B,HR,RBI,HBP,BB,SO,SacB,SacF,SB,CS,AVG,OBP,SLG,OPS',
  ',Zed,Comets,2,9,9,2,2,0,0,0,0,0,0,2,0,0,0,0,.222,.222,.222,.444',
  '5,"Lovelace, Ada",Rockets,17,74,45,18,20,0,2,1,13,3,17,7,2,7,2,0,.444,.556,.600,1.156',
  '7,"Turing, Alan",Rockets*,10,21,17,5,2,0,0,0,2,1,3,7,0,0,2,0,.118,.286,.118,.403',
  '12,"Hopper, Grace (Coach)",Comets,1,3,3,0,0,0,0,0,0,0,0,1,0,0,0,0,.000,.000,.000,.000',
].join('\n');

export const HTO_PITCHING_CSV = [
  'No,Name,Team,G,GS,CG,W,L,SV,SVO,INN,BF,H,R,ER,HR,HBP,BB,IBB,SO,WHIP,WP,OBA,ERA',
  '5,"Lovelace, Ada",Rockets,3,3,0,0,2,0,0,6.1,33,6,8,6,0,2,6,0,3,1.89,1,.240,8.53',
  '9,"Babbage, Charles",Comets,1,0,0,0,0,0,0,,2,0,1,1,0,0,2,0,0,,1,,',
].join('\n');
