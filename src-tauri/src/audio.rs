use crate::models::{AudioDeviceInfo, AudioStatePayload};

#[cfg(windows)]
mod imp {
    use super::{AudioDeviceInfo, AudioStatePayload};
    use std::ffi::c_void;
    use windows::core::{GUID, HRESULT, PCWSTR};
    use windows::Win32::Foundation::PROPERTYKEY;
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{
        eCommunications, eConsole, eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator,
        DEVICE_STATE_ACTIVE,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED, STGM_READ,
    };

    const PKEY_DEVICE_FRIENDLY_NAME: PROPERTYKEY = PROPERTYKEY {
        fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0),
        pid: 14,
    };

    // Standard Windows PolicyConfig COM class & interface used by EarTrumpet / SoundSwitch
    const CLSID_POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    const IID_POLICY_CONFIG: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);

    #[repr(C)]
    struct IPolicyConfigVtbl {
        // IUnknown (0..2)
        query_interface: unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> HRESULT,
        add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
        // IPolicyConfig (3..12)
        get_mix_format: *const c_void,
        get_device_format: *const c_void,
        reset_device_format: *const c_void,
        set_device_format: *const c_void,
        get_processing_period: *const c_void,
        set_processing_period: *const c_void,
        get_share_mode: *const c_void,
        set_share_mode: *const c_void,
        get_property_value: *const c_void,
        set_property_value: *const c_void,
        // Slot 13: SetDefaultEndpoint(PCWSTR wszDeviceId, ERole role)
        set_default_endpoint: unsafe extern "system" fn(*mut c_void, PCWSTR, u32) -> HRESULT,
    }

    #[repr(C)]
    struct IPolicyConfigRaw {
        vtbl: *const IPolicyConfigVtbl,
    }

    struct ComGuard(bool);
    impl ComGuard {
        fn new() -> Self {
            unsafe {
                let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
                Self(hr.is_ok())
            }
        }
    }
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    pub fn get_audio_state() -> Result<AudioStatePayload, String> {
        let _com = ComGuard::new();
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("無法建立音訊列舉器: {e}"))?;

            let default_id = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .ok()
                .and_then(|dev| {
                    let pwstr = dev.GetId().ok()?;
                    let s = pwstr.to_string().ok();
                    CoTaskMemFree(Some(pwstr.0 as *const c_void));
                    s
                })
                .unwrap_or_default();

            let (volume_percent, muted) = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .ok()
                .and_then(|dev| {
                    let ep: IAudioEndpointVolume = dev.Activate(CLSCTX_ALL, None).ok()?;
                    let vol = ep.GetMasterVolumeLevelScalar().ok().unwrap_or(0.5);
                    let m = ep.GetMute().ok().map(|b| b.as_bool()).unwrap_or(false);
                    Some(((vol * 100.0).round().clamp(0.0, 100.0) as u8, m))
                })
                .unwrap_or((50, false));

            let collection = enumerator
                .EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)
                .map_err(|e| format!("無法讀取音訊裝置清單: {e}"))?;
            let count = collection.GetCount().unwrap_or(0);

            let mut devices = Vec::new();
            for i in 0..count {
                let Ok(dev) = collection.Item(i) else {
                    continue;
                };
                let Ok(pwstr) = dev.GetId() else {
                    continue;
                };
                let id = pwstr.to_string().unwrap_or_default();
                CoTaskMemFree(Some(pwstr.0 as *const c_void));

                let name = dev
                    .OpenPropertyStore(STGM_READ)
                    .ok()
                    .and_then(|store| store.GetValue(&PKEY_DEVICE_FRIENDLY_NAME).ok())
                    .map(|prop| prop.to_string())
                    .unwrap_or_else(|| "音訊輸出裝置".to_string());

                devices.push(AudioDeviceInfo {
                    is_default: id == default_id,
                    id,
                    name,
                });
            }

            Ok(AudioStatePayload {
                devices,
                volume_percent,
                muted,
            })
        }
    }

    pub fn set_default_audio_device(device_id: &str) -> Result<(), String> {
        let _com = ComGuard::new();
        let wide: Vec<u16> = device_id.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            let mut raw_ptr: *mut c_void = std::ptr::null_mut();
            let hr = windows::Win32::System::Com::CoCreateInstance::<_, windows::core::IUnknown>(
                &CLSID_POLICY_CONFIG,
                None,
                CLSCTX_ALL,
            )
            .map_err(|e| format!("無法建立 PolicyConfig COM: {e}"))?;

            let qi = windows::core::Interface::as_raw(&hr);
            let vtbl_ptr = *(qi as *const *const IPolicyConfigVtbl);
            let qres = ((*vtbl_ptr).query_interface)(qi, &IID_POLICY_CONFIG, &mut raw_ptr);
            if qres.is_err() || raw_ptr.is_null() {
                return Err(format!("查詢 IPolicyConfig 介面失敗: {qres:?}"));
            }

            let policy = raw_ptr as *mut IPolicyConfigRaw;
            let p_vtbl = (*policy).vtbl;
            let id_pcwstr = PCWSTR(wide.as_ptr());

            let r1 = ((*p_vtbl).set_default_endpoint)(raw_ptr, id_pcwstr, eConsole.0 as u32);
            let r2 = ((*p_vtbl).set_default_endpoint)(raw_ptr, id_pcwstr, eMultimedia.0 as u32);
            let r3 = ((*p_vtbl).set_default_endpoint)(raw_ptr, id_pcwstr, eCommunications.0 as u32);
            ((*p_vtbl).release)(raw_ptr);

            if r1.is_err() && r2.is_err() && r3.is_err() {
                return Err(format!("切換預設音訊裝置失敗: {r1:?}"));
            }
            Ok(())
        }
    }

    pub fn set_master_volume(volume_percent: u8, muted: Option<bool>) -> Result<(), String> {
        let _com = ComGuard::new();
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                    .map_err(|e| format!("無法建立音訊列舉器: {e}"))?;
            let dev = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .map_err(|e| format!("找不到預設音訊輸出: {e}"))?;
            let ep: IAudioEndpointVolume = dev
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("無法存取音量控制: {e}"))?;

            let scalar = (volume_percent.min(100) as f32) / 100.0;
            ep.SetMasterVolumeLevelScalar(scalar, std::ptr::null())
                .map_err(|e| format!("設定音量失敗: {e}"))?;
            if let Some(m) = muted {
                ep.SetMute(m, std::ptr::null())
                    .map_err(|e| format!("設定靜音失敗: {e}"))?;
            }
            Ok(())
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::AudioStatePayload;
    pub fn get_audio_state() -> Result<AudioStatePayload, String> {
        Ok(AudioStatePayload {
            devices: vec![],
            volume_percent: 50,
            muted: false,
        })
    }
    pub fn set_default_audio_device(_device_id: &str) -> Result<(), String> {
        Ok(())
    }
    pub fn set_master_volume(_volume_percent: u8, _muted: Option<bool>) -> Result<(), String> {
        Ok(())
    }
}

pub use imp::{get_audio_state, set_default_audio_device, set_master_volume};
