const WORDS: Record<string, string> = Object.fromEntries(
  ('A Alfa,B Bravo,C Charlie,D Delta,E Echo,F Foxtrot,G Golf,H Hotel,I India,J Juliett,K Kilo,L Lima,M Mike,N November,O Oscar,' +
    'P Papa,Q Quebec,R Romeo,S Sierra,T Tango,U Uniform,V Victor,W Whiskey,X X-ray,Y Yankee,Z Zulu,0 Zero,1 One,2 Two,3 Three,4 Four,' +
    '5 Five,6 Six,7 Seven,8 Eight,9 Nine')
    .split(',')
    .map((p) => p.split(' ') as [string, string]),
);

/** International phonetic spelling of a callsign (the station callsigns come from the config). */
export const phonetic = (callsign: string) => [...callsign.toUpperCase()].map((c) => WORDS[c] ?? c).join(' ');
