/**
 * Text for the Touch Typing Tutor: everyday English words (the most common first), words made of
 * home-row letters for the first lessons, names for practising capitals, and sentences written for
 * Benchtop (the five pangrams at the end are traditional).
 */

const list = (text: string): readonly string[] => text.trim().split(/\s+/);
const unique = (text: string): readonly string[] => [...new Set(list(text))];

/** Everyday words, roughly the most common first: speed tests draw mostly on the first few hundred. */
export const COMMON_WORDS: readonly string[] = unique(`
the of and to a in is it you that he was for on are with as his they be at one have this from or had by not
but what some we can out other were all there when up use your how said an each she which do their time if will
way about many then them write would like so these her long make thing see him two has look more day could go
come did number sound no most people my over know water than call first who may down side been now find any new
work part take get place made live where after back little only round man year came show every good me give our
under name very through just form great think say help low line turn much mean before move right boy old too same
tell does set three want air well also play small end put home read hand large add even land here must big high
such follow act why ask men change went light kind off need house picture try us again animal point mother world
near build self earth father head stand own page should country found answer school grow study still learn plant
cover food sun four between state keep eye never last let thought city tree cross farm hard start might story saw
far sea draw left late run while press close night real life few north open seem together next white children
begin got walk example paper group always music those both mark often letter until mile river car feet care second
book carry took science eat room friend began idea fish mountain stop once base hear horse cut sure watch colour
face wood main enough plain girl usual young ready above ever red list though feel talk bird soon body dog family
direct leave song measure door product black short class wind question happen complete ship area half rock order
fire south problem piece told knew pass since top whole king space heard best hour better true during hundred five
remember step early hold west ground interest reach fast sing listen six table travel less morning ten simple
several toward lay pattern slow centre love person money serve appear road map rain rule pull cold notice voice
unit power town fine certain fly fall lead dark machine note wait plan figure star box field rest correct able
done beauty drive stood front teach week final gave green quick develop ocean warm free minute strong special
mind behind clear tail produce fact street inch nothing course stay wheel full force blue object decide surface
deep moon island foot system busy test record boat common gold possible plane dry wonder laugh thousand ago ran
check game shape hot miss brought heat snow bring yes distant fill east paint language among
able across add afternoon age agree allow alone already although amount angle another apple arrive art attend
aunt autumn away baby bag ball bank basket bath beach bean bear bed bell belt bench bicycle bill blanket board
bone border bottle bottom bowl branch bread breakfast brick bridge bright brother brush bucket bus butter button
buy cake camera camp candle cap card carpet cart castle cat chair chalk chance cheap cheese chess chicken circle
clean clever climb clock cloth cloud coat coffee coin collect comb cook cool copy corner cost cotton count cousin
cow crowd cup curtain cushion dance daughter dear desk dinner dish doctor doll dream dress drink drop duck dust
eagle ear egg elbow empty engine evening exam face fair fan fast feather fence festival film finger flag floor
flower fork forest fruit garden gate gift glass glove goat grass guest hair hammer handle happy hat health heart
helmet hill hobby holiday honey hope hospital hungry husband ink invite iron jacket jar job join joke juice jump
key kettle kitchen kite knee knife knock ladder lake lamp late leaf lemon lesson library lift lion lock lunch
mango market match meal medal milk mirror monkey motor mouse mouth nail neck needle nest news nose nurse office
oil onion orange oven owl pack pan park parrot party pen pencil pepper pet phone pillow pin pipe plate pocket
police pond potato pot prize puzzle queen quiet rabbit radio rail rice ring roof rope rose ruler sail salt sand
saucer scarf school scissors seat seed shelf shirt shoe shop shoulder silver sister skirt sky sleep smile snake
soap sock soft soup spoon spring square stamp station stick stone storm sugar summer swim tea teacher teeth ticket
tiger toast toe tomato tongue tool tooth towel toy train tray trip truck umbrella uncle valley van vase village
wall wallet watch wave weather wedding wheat window winter wire wish wolf wool yard yellow zoo
museum gallery exhibit visitor guide label curator science engine energy motor circuit signal data file code
build design model metal glass sound steam gear lever pulley magnet laser robot rocket planet comet orbit atom
cell battery switch sensor screen keyboard printer camera lens mirror prism spectrum wave pendulum spring clock
compass telescope microscope bridge tower crane pump valve pipe cable socket bulb fuse meter volt current speed
force mass weight pressure liquid solid gas heat cool freeze melt boil mix filter test sample result report
chart graph table column row number value total average percent measure scale length width height depth area
volume angle circle square triangle shape pattern grid point line curve surface edge corner centre middle
`);

/** Words made only of home-row letters (a s d f g h j k l), for the first lessons. */
export const HOME_ROW_WORDS: readonly string[] = list(`
a as ask asks all add adds dad dads sad lad lads had has gas hall halls half shall flash glass flag flags glad
dash hash lash ash fall falls flask salad alas lass sash jag gala saga lags salsa alfalfa shad gall slab
`).filter((word) => /^[asdfghjkl]+$/.test(word));

/** Names, days and months for the capital letters lesson. */
export const NAMES: readonly string[] = list(`
India Delhi Mumbai Chennai Kolkata Bengaluru Hyderabad Pune Jaipur Mysuru Kerala Assam Goa Ganga Kaveri Himalaya
Asia Africa Europe Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June
July August September October November December English Hindi Kannada Tamil Telugu Marathi Bengali Mars Venus
Jupiter Saturn Earth Benchtop Linux Windows Python
`);

export const SENTENCES: readonly string[] = [
  'Keep your fingers on the home row and let each one reach for its own keys.',
  'Accuracy comes first; speed follows when your hands stop guessing.',
  'The museum opens at ten, and the first visitors head straight for the steam engine.',
  'A small lever can lift a heavy load if the pivot is close to the weight.',
  'Every morning the gallery lights come on one row at a time.',
  'The robot followed the black line across the floor and stopped at the red mark.',
  'Rain clouds gathered over the hills, so the children carried their kites back inside.',
  'Light travels from the sun to the earth in a little over eight minutes.',
  'Please save your work before you close the window.',
  'The old radio crackled for a moment, and then the music came through clearly.',
  'Water boils at a lower temperature on a mountain than at the seashore.',
  'She checked the circuit twice, found a loose wire, and fixed it in a minute.',
  'Good notes are short, clear and written on the same day.',
  'The train left the station on time and reached the city before lunch.',
  'A magnet can pull iron filings into neat lines that show its field.',
  'Type slowly at first; your speed will grow on its own.',
  'The planetarium show begins in twenty minutes, so please take your seats.',
  'Our team built a bridge from paper straws that held five kilograms.',
  'Wash your hands, tie your hair back and wear goggles in the workshop.',
  'The library is quiet in the afternoon, which makes it a good place to read.',
  'Two gears of different sizes turn at different speeds.',
  'Bees visit thousands of flowers to make a single jar of honey.',
  'The visitors asked how the clock kept time without a battery.',
  'When the bell rings, the students line up near the main door.',
  'A rocket needs to reach a very high speed to stay in orbit.',
  'The weather in Bengaluru is pleasant for most of the year.',
  'He wrote the address on the parcel and took it to the post office.',
  'Look at the screen as you type, not at your hands.',
  'Plants turn sunlight, water and air into the food they need.',
  'The shop sells tea, coffee, biscuits and fresh fruit.',
  'Is the meeting on Monday or on Tuesday?',
  'What a bright, clear night for looking at the stars!',
  'The engineer measured the beam, checked the load and signed the report.',
  'Old maps show rivers that have since changed their course.',
  'A short break every hour keeps your eyes and wrists fresh.',
  'The kite rose higher as the wind grew stronger.',
  'Each exhibit has a label that explains what it is and how it works.',
  'The printer ran out of paper halfway through the report.',
  'Sound needs air or water to travel; in space there is only silence.',
  'My grandmother still writes letters by hand and posts them every week.',
  'The bus was late, so we walked to the station and caught the next one.',
  'Count the coins, write the total and put the box back on the shelf.',
  'The children laughed when the parrot repeated every word they said.',
  'A thermometer shows how hot or cold something is.',
  'If you make a mistake, keep going and fix it later.',
  'The quick brown fox jumps over the lazy dog.',
  'Sphinx of black quartz, judge my vow.',
  'How vexingly quick daft zebras jump!',
  'The five boxing wizards jump quickly.',
  'Jackdaws love my big sphinx of quartz.',
];
