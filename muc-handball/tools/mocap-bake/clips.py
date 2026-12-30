"""The clip table: which capture of the CMU database becomes which motion of the library.

Source frames are counted in the capture at 120 frames per second, AFTER the artificial T-pose
frame that the BVH conversion puts first (source frame 0 is the first captured frame).
"""
import numpy as np
import canon as C
import process as P

# Subjects captured at 60 frames per second (their files wrongly say 120): checked with gravity, the hips of a
# body in free flight must fall at 9.81 m/s2.
FPS60_SUBJECTS = {33, 34, 139, 141, 143}


def source_fps(clip):
    return 60.0 if int(clip.split('_')[0]) in FPS60_SUBJECTS else 120.0


CLIPS = [
    # --- locomotion cycles (in place; left strike at phase 0, right strike at phase 0.5) -------------------
    dict(name='walk', src='07_01', type='cycle', frames=(63, 129, 194), mode='fwd', desc='walk'),
    dict(name='jog', src='16_35', type='cycle', frames=(4, 52, 101), mode='fwd', desc='run/jog'),
    dict(name='run', src='09_09', type='cycle', frames=(42, 87, 132), mode='fwd', desc='run'),
    dict(name='runFast', src='127_08', type='cycle', frames=(46, 83, 123), lead='R', mode='fwd', desc='Run'),
    dict(name='backpedal', src='09_12', type='cycle', frames=(1600, 1665, 1729), mode='back',
         desc='navigate - walk forward, backward, sideways'),
    dict(name='sideLeft', src='102_28', type='cycle', frames=(196, 230, 244), mode='left', desc='DefensiveMoveSideToSide',
         note='basketball defensive slide towards the left (+X): low stance, arms spread'),
    dict(name='sideRight', src='102_27', type='cycle', frames=(85, 103, 140), mode='right', desc='DefensiveMoveSideToSide',
         note='basketball defensive slide towards the right (-X): low stance, arms spread'),
    dict(name='dribbleWalk', src='06_04', type='cycle', frames=(156, 220, 283), mirror=True, mode='fwd',
         desc='basketball - forward dribble',
         note='right-hand dribble at walking pace (mirrored: the subject dribbles left-handed); the bounce is not locked to the steps'),
    dict(name='dribbleRun', src='102_05', type='cycle', frames=(14, 53, 91), lead='R', mode='fwd',
         desc='RunAndDribble', note='dribble at full running speed'),
    # --- standing ------------------------------------------------------------------------------------------
    dict(name='ready', src='77_03', type='loop', frames=(388, 912), mode='body', fps=30, desc='ready stance',
         note='athletic ready stance with its weight shifts'),
    dict(name='guard', src='102_24', type='oneshot', frames=(214, 216), heading_frames=(205, 216), mode='body', pose=True,
         desc='DefensiveRightStopToStop', note='low defensive stance, arms spread (single pose)'),
    # --- throws, passes, catches -----------------------------------------------------------------------------
    dict(name='throwStep', src='124_01', type='oneshot', frames=(385, 500), yaw=0.0,
         events=dict(cock=425, plant=430, release=445), desc='Baseball Pitch',
         note='hard overarm throw with a stride onto the left foot (from the stride of a baseball pitch); +Z is the throw direction'),
    dict(name='throwStand', src='141_11', type='oneshot', frames=(497, 575), yaw=-91.2, flat='L', toe='R',
         events=dict(cock=519, release=531), desc='Throw and Catch',
         note='light overarm throw, both feet on the floor, left foot forward; +Z is the throw direction'),
    dict(name='passUnder', src='124_12', type='oneshot', frames=(575, 715), yaw=10.0,
         events=dict(release=645), desc='Underhand Toss', note='underhand toss; +Z is the throw direction'),
    dict(name='catchChest', src='141_11', type='oneshot', frames=(440, 497), yaw=-91.2, flat='L', toe='R',
         events=dict(contact=470), desc='Throw and Catch',
         note='two-handed catch in front of the face (hands at about 1.45 m), then the ball is brought down to the chest'),
    dict(name='catchHigh', src='34_02', type='oneshot', frames=(796, 850), heading_frames=(800, 830), mode='body',
         events=dict(contact=816), desc='football - throw, catch, jump around',
         note='two-handed catch above the head with a small hop, leaning back, then the ball is pulled down to the chest'),
    # --- jumps -----------------------------------------------------------------------------------------------
    dict(name='jumpOneFoot', src='127_25', type='oneshot', frames=(15, 190), heading_frames=(15, 63), mode='fwd',
         events=dict(takeoff=63, apex=95, land=134), desc='Run Jump Over',
         note='running jump taking off from the LEFT foot, landing on the right and running on; knees tucked (the subject '
              'clears an obstacle), running arms: lower body of a jump shot, the throwing arm has to come from a throw'),
    dict(name='jumpReach', src='124_06', type='oneshot', frames=(255, 500), heading_frames=(255, 366), mode='fwd',
         events=dict(takeoff=366, apex=411, land=456), desc='Basketball Lay Up',
         note='two steps, jump off both feet, right arm stretched up at the apex (basketball lay-up)'),
    dict(name='jumpBlock', src='124_05', type='oneshot', frames=(330, 500), heading_frames=(330, 370), mode='body',
         events=dict(takeoff=380, apex=412, land=444), desc='Basketball Jump Shot',
         note='standing jump off both feet with both arms raised (basketball jump shot)'),
    dict(name='jumpTwoFoot', src='16_04', type='oneshot', frames=(95, 295), heading_frames=(95, 140), mode='body',
         events=dict(takeoff=160, apex=195, land=232), desc='high jump',
         note='standing vertical jump off both feet with arm swing, and landing'),
    # --- defence, goalkeeper ---------------------------------------------------------------------------------
    dict(name='slideLeft', src='102_24', type='oneshot', frames=(20, 216), heading_frames=(60, 200), mode='body',
         desc='DefensiveRightStopToStop',
         note='from standing: drop into a low stance and slide diagonally, about 40 degrees forward-left (+X, +Z), stop low'),
    dict(name='slideRight', src='102_25', type='oneshot', frames=(40, 250), heading_frames=(73, 240), mode='body',
         desc='DefensiveLeftStopToStop',
         note='from standing: drop into a low stance and slide diagonally, about 40 degrees forward-right (-X, +Z), stop low'),
    dict(name='squatLow', src='13_29', type='oneshot', frames=(3820, 4130), heading_frames=(3820, 3850), mode='body', fps=30,
         events=dict(bottom=3980), desc='jumping jacks, side twists, bend over, squats',
         note='deep squat down and up again, hands in front (low save posture of a goalkeeper)'),
    # --- floor, reactions --------------------------------------------------------------------------------------
    dict(name='getUpSide', src='140_03', type='oneshot', frames=(220, 760), heading_frames=(720, 760), mode='body', fps=30,
         events=dict(up=700), desc='Get Up Laying on Side', note='getting up from lying on the side'),
    dict(name='getUpFront', src='140_01', type='oneshot', frames=(250, 620), heading_frames=(580, 620), mode='body', fps=30,
         events=dict(up=560), desc='Get Up Face Down', note='getting up from lying face down'),
    dict(name='celebrate', src='142_09', type='oneshot', frames=(1480, 1700), heading_frames=(1480, 1700), mode='fwd', fps=30,
         desc='Joy', note='joyful skipping run with both arms raised above the head (travels about 3 m forward)'),
    dict(name='dejected', src='79_71', type='oneshot', frames=(100, 520), heading_frames=(100, 130), mode='body', fps=30,
         desc='sad', note='head down, hand to the face'),
]


def _pick_cycle(t, near, lead=0):
    """Left strike nearest to `near`, the following left strike and the right strike in between."""
    L = P.strikes(t, 0)
    R = P.strikes(t, 1)
    best = None
    for a, b in zip(L[:-1], L[1:]):
        mid = [r for r in R if a < r < b]
        if len(mid) != 1:
            continue
        if best is None or abs(a - near) < abs(best[0] - near):
            best = (a, mid[0], b)
    if best is None:
        raise ValueError('no gait cycle found near frame %s (left strikes %s, right strikes %s)' % (near, L, R))
    return best


def build(s, t):
    """Builds one clip from its spec and the source tracks."""
    kind = s['type']
    if s.get('mirror'):
        t = C.mirror_tracks(t)
    if kind == 'cycle':
        if 'frames' in s:
            f0, fr, f1 = s['frames']
        else:
            f0, fr, f1 = _pick_cycle(t, s['near'])
        clip = P.make_cycle(t, f0, fr, f1, s['mode'], fps=s.get('fps', 60), lead=s.get('lead', 'L'))
        clip['src_frames'] = [f0, f1]
        clip['events'] = {}
    elif kind == 'loop':
        f0, f1 = s['frames']
        clip = P.make_loop(t, f0, f1, mode=s.get('mode', 'body'), fps=s.get('fps', 30), yaw_add=np.radians(s.get('yaw_add', 0)))
        clip['src_frames'] = [f0, f1]
        clip['events'] = {}
    elif kind == 'oneshot':
        f0, f1 = s['frames']
        yaw = s.get('yaw')
        if yaw is None:
            a, b = s.get('heading_frames', (f0, f1))
            yaw = P.heading_of(t, a, b, s.get('mode', 'body'))
        else:
            yaw = np.radians(yaw)
        yaw += np.radians(s.get('yaw_add', 0))
        clip = P.make_oneshot(t, f0, f1, yaw, fps=s.get('fps', 60), origin_frame=s.get('origin'), flat=s.get('flat', ''),
                              toe=s.get('toe', ''))
        clip['src_frames'] = [f0, f1]
        clip['events'] = {k: (v - f0) / t.fps for k, v in s.get('events', {}).items()}
        if s.get('pose'):
            clip['kind'] = 'pose'
            for key in ('q', 'hips', 'contacts', 'balls'):
                clip[key] = clip[key][:1]
            clip['duration'] = 0.0
            clip['events'] = {}
    else:
        raise ValueError('unknown clip type ' + kind)
    return clip
