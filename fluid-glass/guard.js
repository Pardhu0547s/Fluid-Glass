import GObject from 'gi://GObject';

if (GObject._origRegisterClass) {
    GObject.registerClass = GObject._origRegisterClass;
    delete GObject._origRegisterClass;
}

if (globalThis.__fg_gclass_Indicator)
    delete globalThis.__fg_gclass_Indicator;
