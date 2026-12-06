/**
 * A Home Team Online game-by-game scores export (the MSBL Summer 2009 playoffs):
 * two rows per game, one from each team's side, sharing game_id. Hits and
 * errors are often blank.
 */
export const MSBL_2009_PLAYOFF_SCORES_CSV = [
  'game_id,date,time,location,round,team,opponent,home_away,result,runs,hits,errors',
  '1,2009-08-12,19:00,Storey Park,Playoffs,Athletics,Isotopes,away,L,9,14,7',
  '1,2009-08-12,19:00,Storey Park,Playoffs,Isotopes,Athletics,home,W,10,12,1',
  '2,2009-08-13,19:00,Storey Park,Playoffs,Brewers,Pirates,away,W,16,,',
  '2,2009-08-13,19:00,Storey Park,Playoffs,Pirates,Brewers,home,L,4,,',
  '3,2009-08-16,10:00,Storey Park,Playoffs,BlackSox,Grizzlies,away,W,14,14,1',
  '3,2009-08-16,10:00,Storey Park,Playoffs,Grizzlies,BlackSox,home,L,2,12,4',
  '4,2009-08-16,14:00,Storey Park,Playoffs,Tigers,Dodgers,away,L,6,13,3',
  '4,2009-08-16,14:00,Storey Park,Playoffs,Dodgers,Tigers,home,W,9,13,3',
  '5,2009-08-22,13:00,Storey Park,Playoffs,Brewers,Dodgers,away,W,8,,',
  '5,2009-08-22,13:00,Storey Park,Playoffs,Dodgers,Brewers,home,L,4,,',
  '6,2009-08-23,10:00,Storey Park,Playoffs,Dodgers,BlackSox,away,W,11,,',
  '6,2009-08-23,10:00,Storey Park,Playoffs,BlackSox,Dodgers,home,L,5,,',
  '7,2009-08-23,14:00,Storey Park,Playoffs,Brewers,Dodgers,away,W,16,,',
  '7,2009-08-23,14:00,Storey Park,Playoffs,Dodgers,Brewers,home,L,11,,',
].join('\n');
